"""The web server: one page, one WebSocket, one night at a time per browser tab.

    python3 -m uvicorn server.main:app --port 8765
    op run --environment <environmentID> -- python3 -m uvicorn server.main:app --port 8765
"""
import asyncio
import json
import os

import secrets
import time
from urllib.parse import parse_qs

from fastapi import FastAPI, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles

from .brain import Brain
from .characters import CHARACTERS, KEYS, STORY
from .game import RUNS, Night
from .vault import MemoryVault, make_vault, op_ready
from .voice import router as voice_router, voices

WEB = os.path.join(os.path.dirname(os.path.dirname(__file__)), "web")
app = FastAPI(title="All In")
brain = Brain()
vault_state = {"ready": False, "detail": "checking"}
table = {"now": None}            # the night that currently owns the vaults
starting = asyncio.Lock()

# -- visitors from the internet ------------------------------------------------------------
# The stage table (this computer) plays with the real 1Password vaults. Anyone who comes in through
# the public address gets a practice table of their own: an in-memory vault, a short night, their own
# Grok agents, and a limit on how fast they can talk. They can never stop the stage table.
PUBLIC_TABLES = int(os.environ.get("ALLIN_PUBLIC_TABLES", "50"))
PUBLIC_HANDS = int(os.environ.get("ALLIN_PUBLIC_HANDS", "6"))
public_open = {"count": 0}

# Tonight's board: every named night, live while it runs. In memory only, so a restart clears it.
BOARD = {}


def board_name(raw):
    clean = "".join(ch if ch.isprintable() else " " for ch in str(raw or ""))
    return " ".join(clean.split())[:16].strip()


def board_note(night, live=True):
    """Write this night's current coins and keys to the board (cheap: called on every event)."""
    name = getattr(night, "board_name", "")
    if not name:
        return
    try:
        keys = night.vault.holders().get("hero", [])
        coins = night.by_id["hero"].stack
    except Exception:          # the board must never break a night
        return
    BOARD[night.table] = {"id": night.table, "name": name, "keys": list(keys), "coins": int(coins), "hand": int(night.number or 0),
                          "hands": int(night.hands_total), "live": live, "at": time.time()}
    if len(BOARD) > 300:
        for old in sorted(BOARD, key=lambda table: BOARD[table]["at"])[:50]:
            BOARD.pop(old, None)
LOCAL_HOSTS = ("localhost", "127.0.0.1", "[::1]", "::1", "testserver")


def from_outside(headers):
    """True for anyone who reached us through the tunnel rather than on this computer."""
    if headers.get("cf-connecting-ip") or headers.get("x-forwarded-for"):
        return True
    host = (headers.get("host") or "").rsplit(":", 1)[0].lower()
    return host not in LOCAL_HOSTS


# -- the door ------------------------------------------------------------------------------
# Set TABLE_USERNAME and TABLE_PASSWORD (from the 1Password Environment) and the table asks for
# a sign-in. That is how a Grok Bot takes the chair: 1Password fills the login for it, and the
# bot never sees the password. With neither set, the door is open (local play).
DOOR_USER = os.environ.get("TABLE_USERNAME", "")
DOOR_PASS = os.environ.get("TABLE_PASSWORD", "")
seated = set()
OPEN_PATHS = ("/login", "/css/style.css")
LOGIN_PAGE = """<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>All In: the door</title>
<meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/css/style.css"></head>
<body><div class="overlay"><form class="card" method="post" action="/login">
<h1 style="font-size:40px">ALL IN</h1><p class="tag">The Frozen Antler, back room. Members only.</p>
<p style="color:#d4402f">__ERROR__</p>
<label for="username">Name</label><input id="username" name="username" autocomplete="username" autofocus>
<label for="password">Password</label><input id="password" name="password" type="password" autocomplete="current-password">
<button class="hot big" type="submit">knock</button></form></div></body></html>"""


@app.middleware("http")
async def door(request: Request, call_next):
    if DOOR_PASS and request.url.path not in OPEN_PATHS and request.cookies.get("seat") not in seated:
        if request.url.path.startswith("/api"):
            return JSONResponse({"error": "sign in at /login first"}, status_code=401)
        return RedirectResponse("/login", status_code=303)
    return await call_next(request)


@app.get("/login")
async def login_page():
    return HTMLResponse(LOGIN_PAGE.replace("__ERROR__", ""))


@app.post("/login")
async def login(request: Request):
    form = parse_qs((await request.body()).decode(errors="replace"))
    name, password = form.get("username", [""])[0], form.get("password", [""])[0]
    if DOOR_PASS and secrets.compare_digest(name, DOOR_USER) and secrets.compare_digest(password, DOOR_PASS):
        token = secrets.token_urlsafe(24)
        seated.add(token)
        response = RedirectResponse("/play", status_code=303)
        response.set_cookie("seat", token, httponly=True, samesite="lax")
        return response
    return HTMLResponse(LOGIN_PAGE.replace("__ERROR__", "The door stays shut. Wrong name or password."), status_code=401)


@app.on_event("startup")
async def startup():
    await brain.start()
    await voices.start()
    asyncio.create_task(check_vault())


@app.on_event("shutdown")
async def shutdown():
    await brain.close()
    await voices.close()


app.include_router(voice_router)


async def check_vault():
    if os.environ.get("ALLIN_VAULT", "auto") == "memory":
        vault_state.update(ready=False, detail="switched off (ALLIN_VAULT=memory)")
        return
    ready, detail = await op_ready()
    vault_state.update(ready=ready, detail=detail)


PRACTICE = {"ready": False, "public": True,
            "detail": "practice table: keys and cards stay in this server's memory. The real 1Password vaults run on the stage table"}


def status(public=False):
    return {
        "brain": brain.info(), "vault": PRACTICE if public else vault_state, "public": public, "voice": voices.info(),
        "cast": [{"id": character["id"], "name": character["name"]} for character in CHARACTERS.values()],
        "keys": KEYS, "story": STORY,
    }


@app.get("/api/board")
def board():
    rows = sorted(BOARD.values(), key=lambda row: (-len(row["keys"]), -row["coins"], row["at"]))
    order = list(KEYS)
    return {"players": len(rows), "rows": [{**row, "keys": sorted(row["keys"], key=order.index)} for row in rows[:15]]}


@app.get("/api/status")
async def api_status():
    return status()


@app.get("/api/runs")
async def api_runs():
    """Recorded nights, newest first, for replaying on stage if the network fails."""
    found = []
    if os.path.isdir(RUNS):
        for name in sorted(os.listdir(RUNS), reverse=True):
            if name.startswith("night-") and name.endswith(".json"):
                try:
                    with open(os.path.join(RUNS, name)) as file:
                        run = json.load(file)
                    found.append({"name": name, "mode": run.get("mode"), "result": run.get("result"),
                                  "keys": len(run.get("keys_home", [])), "grok": bool(run.get("brain", {}).get("live")),
                                  "vault": run.get("vault"), "seconds": int(run["events"][-1]["t"]) if run.get("events") else 0})
                except (OSError, ValueError, KeyError):
                    continue
    return found[:30]


@app.get("/api/runs/{name}")
async def api_run(name: str):
    path = os.path.join(RUNS, os.path.basename(name))
    if not (name.startswith("night-") and name.endswith(".json") and os.path.isfile(path)):
        return JSONResponse({"error": "no such recording"}, status_code=404)
    with open(path) as file:
        return json.load(file)


@app.get("/")
async def landing():
    page = os.path.join(WEB, "landing", "index.html")
    return FileResponse(page if os.path.isfile(page) else os.path.join(WEB, "index.html"),
                        headers={"Cache-Control": "no-store"})


@app.get("/play")
async def play():
    return FileResponse(os.path.join(WEB, "index.html"), headers={"Cache-Control": "no-store"})


@app.get("/play/")
async def play_slash():
    return RedirectResponse("/play", status_code=308)


@app.websocket("/ws")
async def table_socket(socket: WebSocket):
    if DOOR_PASS and socket.cookies.get("seat") not in seated:
        await socket.close(code=4401)
        return
    await socket.accept()
    public = from_outside(socket.headers)
    night, task = None, None
    holding = False                  # whether this visitor holds one of the public tables
    lock = asyncio.Lock()

    async def stop(old, why=""):
        """Stop a night and wait until it has really stopped, so its vault writes cannot land later."""
        if old and not old["task"].done():
            old["task"].cancel()
            await asyncio.gather(old["task"], return_exceptions=True)
            if why:
                await old["send"]({"type": "error", "text": why})

    async def send(event):
        if night:
            if not public:     # voices only at the stage table, to save Inworld credit; never on a line a person typed
                event = voices.attach(event, night.table, night.mode)
            board_note(night, live=event.get("type") != "night_end")
        async with lock:
            try:
                await socket.send_json(event)
            except (RuntimeError, WebSocketDisconnect):
                pass

    async def vault_feed(event):
        print(f"vault {'ok  ' if event.get('ok', True) else 'FAIL'} {event.get('text', '')} ({event.get('ms')} ms)", flush=True)
        await send({"type": "vault", **event})

    async def end_mine():
        """Stop this visitor's own night, if any, and close its agents."""
        if task and not task.done():
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
        if night:
            board_note(night, live=False)
            await brain.forget(night.table)

    await send({"type": "hello", **status(public)})
    try:
        while True:
            message = await socket.receive_json()
            if message.get("type") == "start":
                try:
                    pace, hands = float(message.get("pace", 1.0)), int(message.get("hands", 12))
                except (TypeError, ValueError):
                    pace, hands = 1.0, 12
                if public:
                    pace = max(0.3, min(2.0, pace))
                if public:
                    await end_mine()
                    if not holding and public_open["count"] >= PUBLIC_TABLES:
                        await send({"type": "notice", "text": "Every chair is taken right now. Try again in a few minutes."})
                        continue
                    if not holding:
                        holding = True
                        public_open["count"] += 1
                    vault = MemoryVault(vault_feed)
                    vault.label = "practice vault (online table)"
                    night = Night(send, brain, vault, mode=message.get("mode", "human"),
                                  hands=min(hands, PUBLIC_HANDS), seed=message.get("seed"),
                                  briefing=str(message.get("briefing", ""))[:600],
                                  ask_all_in=bool(message.get("ask_all_in", True)),
                                  pace=pace, record=False, talk_gap=4.0)
                    night.board_name = board_name(message.get("name")) or f"Guest {len(BOARD) + 1}"
                    task = asyncio.create_task(night.run())
                    continue
                # The stage table: the vaults hold one table, so a new night from any local tab ends the one running.
                async with starting:
                    mine = table.get("now")
                    table["now"] = None
                    await stop(mine, "" if mine and mine["send"] is send else "Another tab started a night; this table has stopped.")
                if night:
                    await brain.forget(night.table)
                vault, why = await make_vault(vault_feed, os.environ.get("ALLIN_VAULT", "auto"),
                                              seal_cards=os.environ.get("ALLIN_SEAL_CARDS", "1") != "0")
                vault_state.update(ready=vault.kind == "1password", detail=why)
                night = Night(send, brain, vault, mode=message.get("mode", "human"),
                              hands=hands, seed=message.get("seed"),
                              briefing=str(message.get("briefing", ""))[:1500],
                              ask_all_in=bool(message.get("ask_all_in", True)),
                              pace=pace)
                night.board_name = board_name(message.get("name"))      # the stage table joins the board only when named
                task = asyncio.create_task(night.run())
                table["now"] = {"task": task, "send": send}
            elif message.get("type") == "status":
                await send({"type": "hello", **status(public)})
            elif night:
                await night.handle(message)
    except (WebSocketDisconnect, ValueError):
        pass
    finally:
        if holding:            # free the chair first: the awaits below may be cut short
            holding = False
            public_open["count"] -= 1
        await end_mine()


class FreshFiles(StaticFiles):
    """Static files that are never cached, so an edit shows on the next reload."""

    async def get_response(self, path, scope):
        response = await super().get_response(path, scope)
        response.headers["Cache-Control"] = "no-store"
        return response


app.mount("/", FreshFiles(directory=WEB, html=True), name="web")
