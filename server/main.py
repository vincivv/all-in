"""The web server: one page, one WebSocket, one night at a time per browser tab.

    python3 -m uvicorn server.main:app --port 8765
    op run --environment <environmentID> -- python3 -m uvicorn server.main:app --port 8765
"""
import asyncio
import json
import os

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from .brain import Brain
from .characters import CHARACTERS, KEYS, STORY
from .game import RUNS, Night
from .vault import make_vault, op_ready

WEB = os.path.join(os.path.dirname(os.path.dirname(__file__)), "web")
app = FastAPI(title="All In")
brain = Brain()
vault_state = {"ready": False, "detail": "checking"}


@app.on_event("startup")
async def startup():
    await brain.start()
    asyncio.create_task(check_vault())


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
    await socket.accept()
    night, task = None, None
    lock = asyncio.Lock()

    async def send(event):
        async with lock:
            try:
                await socket.send_json(event)
            except (RuntimeError, WebSocketDisconnect):
                pass

    async def vault_feed(event):
        await send({"type": "vault", **event})

    await send({"type": "hello", **status()})
    try:
        while True:
            message = await socket.receive_json()
            if message.get("type") == "start":
                if task:
                    task.cancel()
                vault, why = await make_vault(vault_feed, os.environ.get("ALLIN_VAULT", "auto"),
                                              seal_cards=os.environ.get("ALLIN_SEAL_CARDS", "1") != "0")
                vault_state.update(ready=vault.kind == "1password", detail=why)
                night = Night(send, brain, vault, mode=message.get("mode", "human"),
                              hands=message.get("hands", 12), seed=message.get("seed"),
                              briefing=str(message.get("briefing", ""))[:1500],
                              ask_all_in=bool(message.get("ask_all_in", True)),
                              pace=float(message.get("pace", 1.0)))
                task = asyncio.create_task(night.run())
            elif message.get("type") == "status":
                await send({"type": "hello", **status()})
            elif night:
                await night.handle(message)
    except WebSocketDisconnect:
        pass
    finally:
        if task:
            task.cancel()


class FreshFiles(StaticFiles):
    """Static files that are never cached, so an edit shows on the next reload."""

    async def get_response(self, path, scope):
        response = await super().get_response(path, scope)
        response.headers["Cache-Control"] = "no-store"
        return response


app.mount("/", FreshFiles(directory=WEB, html=True), name="web")
