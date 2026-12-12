"""A workshop machine that only runs while its key is home.

Run one of these next to the game. Every few seconds it asks 1Password for its own key in
the workshop vault. While the key is in another player's vault the read fails and the
machine stays dark. The key's value is never printed: only a short fingerprint of it.

    python3 scripts/workshop_service.py sleigh
"""
import hashlib
import subprocess
import sys
import time

KEY = sys.argv[1] if len(sys.argv) > 1 else "sleigh"
REFERENCE = f"op://allin-workshop/{KEY}/password"

print(f"{KEY}: checking {REFERENCE} every 5 seconds. Ctrl-C to stop.")
state = None
while True:
    result = subprocess.run(["op", "read", REFERENCE], capture_output=True, text=True)
    online = result.returncode == 0 and bool(result.stdout.strip())
    if online != state:
        state = online
        stamp = time.strftime("%H:%M:%S")
        if online:
            mark = hashlib.sha256(result.stdout.strip().encode()).hexdigest()[:8]
            print(f"[{stamp}] {KEY}: ONLINE  (key present, fingerprint {mark})")
        else:
            print(f"[{stamp}] {KEY}: OFFLINE (the key is not in the workshop vault)")
    time.sleep(5)
