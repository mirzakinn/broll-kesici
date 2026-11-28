#!/bin/zsh
# Double-click in Finder: starts the server and opens the browser. Press Ctrl+C in this window to stop.
cd "$(dirname "$0")"
PORT=8765
# Stop a previous instance of this app so the latest code is used
for pid in $(lsof -tiTCP:$PORT -sTCP:LISTEN 2>/dev/null); do
  if ps -p "$pid" -o command= | grep -q "server.py"; then
    echo "Önceki sunucu kapatılıyor ($pid)..."
    kill "$pid"; sleep 0.5
  fi
done
exec python3 server.py --port $PORT --open
