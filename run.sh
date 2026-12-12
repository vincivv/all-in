#!/bin/sh
# Start the game. With a 1Password Environment ID, every secret comes from 1Password:
#   ./run.sh <environmentID>
# Without one, the game still runs, with stand-in brains unless XAI_API_KEY is already set:
#   ./run.sh
cd "$(dirname "$0")" || exit 1
if [ -n "$1" ]; then
  exec op run --environment "$1" -- python3 -m uvicorn server.main:app --port 8765
fi
exec python3 -m uvicorn server.main:app --port 8765
