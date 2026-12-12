#!/bin/sh
# Start the game. With a 1Password Environment ID, every secret comes from 1Password:
#   ./run.sh <environmentID>
# Without one, the game still runs, with stand-in brains unless XAI_API_KEY is already set:
#   ./run.sh
# Another port:  PORT=8766 ./run.sh <environmentID>
cd "$(dirname "$0")" || exit 1
PORT="${PORT:-8765}"
if lsof -nP -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "Port $PORT is already in use (another copy of the game?). Stop it, or run: PORT=8766 ./run.sh $1"
  exit 1
fi
echo "All In: http://localhost:$PORT"
if [ -n "$1" ]; then
  exec op run --environment "$1" -- python3 -m uvicorn server.main:app --port "$PORT"
fi
exec python3 -m uvicorn server.main:app --port "$PORT"
