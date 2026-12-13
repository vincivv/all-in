"""Character voices, spoken by Inworld TTS (https://docs.inworld.ai).

Every line a model says at the table can be spoken in that character's own voice. The server makes
the audio; the browser only fetches clips by id. Text never comes from a request, only from lines the
game itself produced, and a line the visitor typed (the hero in "take the chair" mode) is never voiced.

    INWORLD_API_KEY        the Base64 credential copied from Inworld Portal (or an op:// reference)
    INWORLD_MODEL          default inworld-tts-2 (the model that takes acting instructions)
    INWORLD_VOICE_YETI     optional voiceId overrides; otherwise the voices named allin-yeti,
    INWORLD_VOICE_KRAMPUS  allin-krampus, allin-dracula and allin-ace are looked up in the workspace,
    INWORLD_VOICE_DRACULA  with built-in Inworld voices as the fallback
    INWORLD_VOICE_ACE
    INWORLD_DAILY_CHARS    characters per day before voicing stops (default 0: no cap, voice until Inworld says no)
    INWORLD_AT_ONCE        syntheses in flight at once (default 2: the free plan's concurrency)

    python3 -m server.voice check     # list the voices found and speak one line per character
"""
import asyncio
import base64
import datetime
import os
import re
import secrets
import sys
import time
from collections import OrderedDict

import httpx
from fastapi import APIRouter
from fastapi.responses import JSONResponse, Response

from .vault import OpError, op

API = os.environ.get("INWORLD_BASE_URL", "https://api.inworld.ai").rstrip("/")
SPEAKERS = ("yeti", "krampus", "dracula", "hero")
NAMES = {"yeti": "allin-yeti", "krampus": "allin-krampus", "dracula": "allin-dracula", "hero": "allin-ace"}
SHORT = {"yeti": "yeti", "krampus": "krampus", "dracula": "dracula", "hero": "ace"}
# Built-in voices to fall back on, best first. Dennis and Alex appear in Inworld's own docs, so they come last.
FALLBACK = {
    "yeti": ["Hades", "Victor", "Theodore", "Dennis"],
    "krampus": ["Dominus", "Hades", "Trevor", "Theodore", "Dennis"],
    "dracula": ["Edward", "Theodore", "Victor", "Dennis"],
    "hero": ["Pixie", "Oliver", "Timothy", "Alex"],
}
# How each character speaks, before the mood of the moment is added. Short: every character is billed.
STYLE = {
    "yeti": "slow, deep and rumbling",
    "krampus": "low, gravelly menace, never shouting",
    "dracula": "unhurried, theatrical old-world courtesy",
    "hero": "bright, quick and cheeky",
}
LINE_LIMIT = 220
CLIP_LIFE = 600          # seconds a clip is kept
CLIP_KEEP = 200          # clips kept at most
CLIP_WAIT = 20           # seconds a request waits for a clip still being made
PAUSE_AFTER = 3          # Inworld failures in a row before voices pause (out of credit, rate limits, outages)
PAUSE_FOR = 300          # seconds voices stay off before one line tries Inworld again
TOO_LATE = 8             # seconds a line may wait for a free Inworld slot; later than that nobody hears it


def tidy_line(text, limit=LINE_LIMIT):
    """The words only: no [tags] or <markup> from the line itself, so nothing in it can steer the voice."""
    text = re.sub(r"[\[\]<>{}]", " ", str(text or ""))
    text = re.sub(r"\s+", " ", text).strip()
    if len(text) > limit:
        text = text[:limit].rsplit(" ", 1)[0].rstrip(",;:-") + "..."
    return text


def acting(who, mood=None):
    """One acting instruction for the next line: the character's manner plus how it feels right now."""
    parts = [STYLE.get(who, "natural")]
    feeling, tilt = mood if mood else ("", 10)
    feeling = re.sub(r"[^a-z \-]", "", str(feeling or "").lower()).strip()[:24]
    if feeling and feeling not in ("steady", "ready", "neutral"):
        parts.append(f"feeling {feeling}")
    if tilt >= 70:
        parts.append("barely holding back fury, louder and sharper")
    elif tilt >= 45:
        parts.append("rattled and tense")
    elif tilt <= 15:
        parts.append("calm and in control")
    return "[" + ", ".join(parts) + "]"


def norm(name):
    return re.sub(r"[^a-z0-9]", "", str(name or "").lower())


class VoiceError(RuntimeError):
    def __init__(self, text, stop=False):
        super().__init__(text)
        self.stop = stop             # Inworld said no for a reason that will not pass in seconds (credit, quota)


class Late(VoiceError):
    """The line waited too long for a free slot: dropped without asking Inworld, so nothing is spent."""


class Clip:
    def __init__(self, who):
        self.who = who
        self.made = time.time()
        self.done = asyncio.Event()
        self.audio = b""
        self.failed = False


class Voices:
    def __init__(self, http=None):
        self.http = http
        self.key = ""
        self.live = False
        self.status = "voices off: no INWORLD_API_KEY set; lines are text only"
        self.model = os.environ.get("INWORLD_MODEL", "inworld-tts-2")
        self.budget = int(os.environ.get("INWORLD_DAILY_CHARS", "0") or 0)
        self.at_once = max(1, int(os.environ.get("INWORLD_AT_ONCE", "2") or 2))
        self.day = datetime.date.today()
        self.chars_used = 0
        self.spoken = self.failures = self.skipped = 0
        self.in_row = 0              # Inworld failures in a row
        self.paused_until = 0.0      # while in the future, lines stay text only
        self.ready_status = ""
        self.voice_ids = {}          # who -> voiceId
        self.voice_names = {}        # who -> "allin-yeti (designed)" etc., for the screen
        self.moods = OrderedDict()   # (table, seat) -> (feeling, tilt)
        self.clips = OrderedDict()   # clip id -> Clip
        self.tasks = set()
        self.slots = None

    # -- set-up ------------------------------------------------------------------------------
    def _safe(self, problem):
        text = problem if isinstance(problem, str) else f"{type(problem).__name__}: {problem}"
        text = str(text)[:200]
        if self.key:
            text = text.replace(self.key, "[key]")
        return text

    async def start(self):
        """Never raises. Leaves self.live and self.status saying what happened."""
        try:
            key = os.environ.get("INWORLD_API_KEY", "").strip().strip('"').strip("'")
            if key.startswith("op://"):
                try:
                    key = await op("read", key)
                except OpError as problem:
                    self.status = f"voices off: could not read the Inworld key from 1Password ({problem})"
                    return
            if key.lower().startswith("basic "):
                key = key[6:].strip()
            if not key or key.startswith("paste-"):
                return
            self.key = key
            self.slots = asyncio.Semaphore(self.at_once)
            if self.http is None:
                self.http = httpx.AsyncClient(timeout=30)
            listed, why = [], ""
            try:
                listed = await self._list_voices()
            except VoiceError as problem:
                if "refused" in str(problem):
                    self.status = f"voices off: {self._safe(str(problem))}"
                    return
                why = f" (could not list voices: {self._safe(str(problem))})"
            self._choose(listed)
            self.live = True
            names = ", ".join(f"{SHORT[who]}={self.voice_names[who]}" for who in SPEAKERS)
            self.status = self.ready_status = f"Inworld voices on ({self.model}): {names}{why}"
        except Exception as problem:     # a voice problem must never stop the game
            self.live = False
            self.status = f"voices off: {self._safe(problem)}"

    async def _list_voices(self):
        found, token = [], ""
        for _ in range(4):
            params = {"pageSize": "1000"}
            if token:
                params["pageToken"] = token
            try:
                response = await self.http.get(f"{API}/voices/v1/voices", params=params, headers=self._headers())
            except httpx.HTTPError as problem:
                raise VoiceError(f"network: {type(problem).__name__}")
            if response.status_code in (401, 403):
                raise VoiceError(f"Inworld refused the key ({response.status_code})")
            if response.status_code >= 400:
                raise VoiceError(f"listing voices: {response.status_code}")
            data = response.json()
            found += data.get("voices") or []
            token = data.get("nextPageToken") or ""
            if not token:
                break
        return found

    def _choose(self, listed):
        by_id = {voice.get("voiceId"): voice for voice in listed if voice.get("voiceId")}
        custom = [voice for voice in listed if str(voice.get("source", "")).upper() not in ("SYSTEM", "")]
        for who in SPEAKERS:
            override = os.environ.get(f"INWORLD_VOICE_{SHORT[who].upper()}", "").strip()
            if override:
                self.voice_ids[who], self.voice_names[who] = override, "set by INWORLD_VOICE_" + SHORT[who].upper()
                continue
            designed = [voice for voice in listed if norm(voice.get("displayName")) == norm(NAMES[who])]
            designed = designed or [voice for voice in custom if norm(voice.get("displayName")).endswith(norm(SHORT[who]))]
            if designed:
                voice = designed[0]
                self.voice_ids[who] = voice["voiceId"]
                self.voice_names[who] = f"{voice.get('displayName') or NAMES[who]} (designed)"
                continue
            picks = [name for name in FALLBACK[who] if name in by_id] if by_id else [FALLBACK[who][-1]]
            pick = picks[0] if picks else FALLBACK[who][-1]
            self.voice_ids[who], self.voice_names[who] = pick, f"{pick} (built-in)"

    def _headers(self):
        return {"Authorization": f"Basic {self.key}", "Content-Type": "application/json"}

    # -- speaking --------------------------------------------------------------------------
    def _spend(self, cost):
        today = datetime.date.today()
        if today != self.day:
            self.day, self.chars_used = today, 0
        if self.budget and self.chars_used + cost > self.budget:
            self.skipped += 1
            self.status = (f"voices paused: today's budget of {self.budget} characters is used up; "
                           f"lines are text only until tomorrow")
            return False
        self.chars_used += cost
        return True

    def _trim(self):
        now = time.time()
        for clip_id in [clip_id for clip_id, clip in self.clips.items() if now - clip.made > CLIP_LIFE]:
            self.clips.pop(clip_id, None)
        while len(self.clips) > CLIP_KEEP:
            self.clips.popitem(last=False)
        while len(self.moods) > 400:
            self.moods.popitem(last=False)

    def attach(self, event, table="", mode="human"):
        """Called on every event the server sends. Fast, never raises, returns the event to send."""
        try:
            kind = event.get("type")
            if kind == "mood":
                seat = event.get("seat")
                if seat in SPEAKERS:
                    try:
                        tilt = int(float(event.get("tilt", 10)))
                    except (TypeError, ValueError):
                        tilt = 10
                    self.moods[(table, seat)] = (event.get("feeling", ""), tilt)
                    self.moods.move_to_end((table, seat))
                return event
            if kind != "say" or not self.live or time.time() < self.paused_until:
                return event          # voices off or paused: the line plays as text
            seat = event.get("seat")
            if seat not in SPEAKERS or (seat == "hero" and mode != "helper"):
                return event          # a line typed by a visitor is never voiced
            voice_id = self.voice_ids.get(seat)
            text = tidy_line(event.get("text"))
            if not voice_id or not re.search(r"[A-Za-z0-9]", text):
                return event
            loop = asyncio.get_running_loop()
            spoken = f"{acting(seat, self.moods.get((table, seat)))} {text}"
            if not self._spend(len(spoken)):
                return event
            clip_id = secrets.token_urlsafe(12)
            clip = Clip(seat)
            self.clips[clip_id] = clip
            self._trim()
            task = loop.create_task(self._make(clip, voice_id, spoken))
            self.tasks.add(task)
            task.add_done_callback(self.tasks.discard)
            return {**event, "voice": f"/api/voice/{clip_id}"}
        except Exception:
            return event

    async def _make(self, clip, voice_id, spoken):
        try:
            clip.audio, used = await self.synthesize(voice_id, spoken, made=clip.made)
            self.chars_used += used - len(spoken)       # settle the estimate with what Inworld counted
            self.spoken += 1
            if self.in_row or self.paused_until:
                self.status = self.ready_status or "Inworld voices on"
            self.in_row, self.paused_until = 0, 0.0
        except asyncio.CancelledError:
            clip.failed = True
            raise
        except Late:
            clip.failed = True
            self.skipped += 1
            self.chars_used = max(0, self.chars_used - len(spoken))
        except Exception as problem:
            clip.failed = True
            self.failures += 1
            self.in_row += 1
            self.chars_used = max(0, self.chars_used - len(spoken))
            self.status = f"last voice failed: {self._safe(problem)}"
            if "refused the key" in str(problem):
                self.live = False
            elif getattr(problem, "stop", False) or self.in_row >= PAUSE_AFTER:
                self.paused_until = time.time() + PAUSE_FOR
                self.status = (f"voices paused: Inworld stopped answering ({self._safe(problem)}); "
                               f"lines are text only, trying again in {PAUSE_FOR // 60} minutes")
        finally:
            clip.done.set()

    async def synthesize(self, voice_id, spoken, made=None):
        """Audio bytes (MP3) and the characters Inworld counted, for one line."""
        body = {"text": spoken, "voiceId": voice_id, "modelId": self.model,
                "audioConfig": {"audioEncoding": "MP3", "bitRate": 64000}}
        async with self.slots:
            if made and time.time() - made > TOO_LATE:
                raise Late("the line waited too long for a free voice slot")
            for attempt in range(2):
                try:
                    response = await self.http.post(f"{API}/tts/v1/voice", json=body, headers=self._headers(), timeout=25)
                except httpx.HTTPError as problem:
                    if attempt == 0:
                        await asyncio.sleep(0.8)
                        continue
                    raise VoiceError(f"network: {type(problem).__name__}")
                if response.status_code in (401, 403):
                    raise VoiceError(f"Inworld refused the key ({response.status_code})")
                if response.status_code == 429 or response.status_code >= 500:
                    if attempt == 0:
                        await asyncio.sleep(0.8)
                        continue
                if response.status_code >= 400:
                    said = self._safe(response.text[:140])
                    stop = response.status_code in (402, 429) or \
                        re.search(r"quota|credit|exhaust|balance|billing|insufficient", said, re.I) is not None
                    raise VoiceError(f"Inworld said {response.status_code}: {said}", stop=stop)
                data = response.json()
                audio = base64.b64decode(data.get("audioContent") or "")
                if not audio:
                    raise VoiceError("Inworld sent no audio")
                used = (data.get("usage") or {}).get("processedCharactersCount") or len(spoken)
                return audio, int(used)
        raise VoiceError("no answer")

    def info(self):
        return {
            "live": self.live, "status": self.status, "model": self.model,
            "voices": {SHORT[who]: name for who, name in self.voice_names.items()},
            "chars_used": self.chars_used, "budget": self.budget,
            "spoken": self.spoken, "failures": self.failures, "skipped": self.skipped,
        }

    async def close(self):
        for task in list(self.tasks):
            task.cancel()
        if self.tasks:
            await asyncio.gather(*self.tasks, return_exceptions=True)
        if self.http is not None:
            try:
                await self.http.aclose()
            except Exception:
                pass
            self.http = None


voices = Voices()
router = APIRouter()


@router.get("/api/voice/{clip_id}")
async def voice_clip(clip_id: str):
    clip = voices.clips.get(clip_id)
    if clip is None or time.time() - clip.made > CLIP_LIFE:
        return JSONResponse({"error": "no such clip"}, status_code=404)
    try:
        await asyncio.wait_for(clip.done.wait(), CLIP_WAIT)
    except asyncio.TimeoutError:
        return JSONResponse({"error": "the clip is not ready"}, status_code=503)
    if clip.failed or not clip.audio:
        return JSONResponse({"error": "the clip could not be made"}, status_code=503)
    return Response(clip.audio, media_type="audio/mpeg", headers={"Cache-Control": "private, max-age=600"})


# -- python3 -m server.voice check ------------------------------------------------------------
LINES = {
    "yeti": "Yeti stays. Lights brought Yeti in. Two coins keep him here.",
    "krampus": "Pride spends. Fear collects. Your oven cooks either way.",
    "dracula": "How charming. I shall decline this particular invitation.",
    "hero": "Twelve already, Krampus? Pride spends loud. That sleigh key still listening?",
}
OUT = "/private/tmp/claude-501/s/383294153295/scratchpad"


async def check():
    checker = Voices()
    await checker.start()
    print(checker.status)
    if not checker.live:
        return 1
    for who in SPEAKERS:
        print(f"  {SHORT[who]:8} {checker.voice_names[who]}  voiceId={checker.voice_ids[who]}")
    failed = 0
    for who in SPEAKERS:
        spoken = f"{acting(who)} {LINES[who]}"
        started = time.time()
        try:
            audio, used = await checker.synthesize(checker.voice_ids[who], spoken)
            path = os.path.join(OUT, f"voice-{SHORT[who]}.mp3")
            with open(path, "wb") as file:
                file.write(audio)
            print(f"  ok   {SHORT[who]:8} {len(audio) // 1024} KB, {used} characters, {time.time() - started:.1f}s -> {path}")
        except Exception as problem:
            failed += 1
            print(f"  FAIL {SHORT[who]:8} {checker._safe(problem)}")
    await checker.close()
    return 1 if failed else 0


if __name__ == "__main__":
    if sys.argv[1:] == ["check"]:
        sys.exit(asyncio.run(check()))
    print(__doc__)
