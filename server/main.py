"""The web server: one page, one WebSocket, one night at a time per browser tab.

    python3 -m uvicorn server.main:app --port 8765
    op run --environment <environmentID> -- python3 -m uvicorn server.main:app --port 8765
"""
import asyncio
import json
import os

import secrets
from urllib.parse import parse_qs

from fastapi import FastAPI, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles

from .brain import Brain
from .characters import CHARACTERS, KEYS, STORY
from .game import RUNS, Night
from .vault import make_vault, op_ready

WEB = os.path.join(os.path.dirname(os.path.dirname(__file__)), "web")
app = FastAPI(title="All In")
brain = Brain()
vault_state = {"ready": False, "detail": "checking"}
table = {"now": None}            # the night that currently owns the vaults
starting = asyncio.Lock()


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
        response = RedirectResponse("/", status_code=303)
        response.set_cookie("seat", token, httponly=True, samesite="lax")
        return response
    return HTMLResponse(LOGIN_PAGE.replace("__ERROR__", "The door stays shut. Wrong name or password."), status_code=401)


@app.on_event("startup")
async def startup():
    await brain.start()
    asyncio.create_task(check_vault())


@app.on_event("shutdown")
async def shutdown():
    await brain.close()


async def check_vault():
    if os.environ.get("ALLIN_VAULT", "auto") == "memory":
        vault_state.update(ready=False, detail="switched off (ALLIN_VAULT=memory)")
        return
    ready, detail = await op_ready()
    vault_state.update(ready=ready, detail=detail)


def status():
    return {
        "brain": brain.info(), "vault": vault_state,
        "cast": [{"id": character["id"], "name": character["name"]} for character in CHARACTERS.values()],
        "keys": KEYS, "story": STORY,
    }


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


@app.websocket("/ws")
async def table_socket(socket: WebSocket):
    if DOOR_PASS and socket.cookies.get("seat") not in seated:
        await socket.close(code=4401)
        return
    await socket.accept()
    night, task = None, None
    lock = asyncio.Lock()

    async def stop(old, why=""):
        """Stop a night and wait until it has really stopped, so its vault writes cannot land later."""
        if old and not old["task"].done():
            old["task"].cancel()
            await asyncio.gather(old["task"], return_exceptions=True)
            if why:
                await old["send"]({"type": "error", "text": why})

    async def send(event):
        async with lock:
            try:
                await socket.send_json(event)
            except (RuntimeError, WebSocketDisconnect):
                pass

    async def vault_feed(event):
        print(f"vault {'ok  ' if event.get('ok', True) else 'FAIL'} {event.get('text', '')} ({event.get('ms')} ms)", flush=True)
        await send({"type": "vault", **event})

    await send({"type": "hello", **status()})
    try:
        while True:
            message = await socket.receive_json()
            if message.get("type") == "start":
                # The vaults hold one table. A new night, from this tab or any other, ends the one running.
                async with starting:
                    mine = table.get("now")
                    table["now"] = None
                    await stop(mine, "" if mine and mine["send"] is send else "Another tab started a night; this table has stopped.")
                vault, why = await make_vault(vault_feed, os.environ.get("ALLIN_VAULT", "auto"),
                                              seal_cards=os.environ.get("ALLIN_SEAL_CARDS", "1") != "0")
                vault_state.update(ready=vault.kind == "1password", detail=why)
                night = Night(send, brain, vault, mode=message.get("mode", "human"),
                              hands=message.get("hands", 12), seed=message.get("seed"),
                              briefing=str(message.get("briefing", ""))[:1500],
                              ask_all_in=bool(message.get("ask_all_in", True)),
                              pace=float(message.get("pace", 1.0)))
                task = asyncio.create_task(night.run())
                table["now"] = {"task": task, "send": send}
            elif message.get("type") == "status":
                await send({"type": "hello", **status()})
            elif night:
                await night.handle(message)
    except WebSocketDisconnect:
        pass
    finally:
        if task:
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)


class FreshFiles(StaticFiles):
    """Static files that are never cached, so an edit shows on the next reload."""

    async def get_response(self, path, scope):
        response = await super().get_response(path, scope)
        response.headers["Cache-Control"] = "no-store"
        return response


app.mount("/", FreshFiles(directory=WEB, html=True), name="web")
