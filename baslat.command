#!/bin/zsh
# Finder'da çift tıkla: sunucuyu başlatır ve tarayıcıda açar. Kapatmak için bu pencerede Ctrl+C.
cd "$(dirname "$0")"
exec python3 server.py --open
