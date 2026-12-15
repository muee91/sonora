#!/bin/zsh
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:$PATH"
[ -f "$HOME/.zprofile" ] && source "$HOME/.zprofile" >/dev/null 2>&1 || true
[ -f "$HOME/.zshrc" ] && source "$HOME/.zshrc" >/dev/null 2>&1 || true
cd "$(dirname "$0")/.." || exit 1

PORT=8788
PID_FILE="$HOME/Library/Logs/Sonora.pid"
mkdir -p "$(dirname "$PID_FILE")"

if lsof -tiTCP:${PORT} -sTCP:LISTEN >/dev/null 2>&1; then
  echo "Sonora is already running on http://127.0.0.1:${PORT}/"
  open "http://127.0.0.1:${PORT}/"
  exit 0
fi

echo "Starting Sonora (Full-Stack Server): http://127.0.0.1:${PORT}/"
(
  for _ in {1..40}; do
    if curl -fsS --noproxy '*' "http://127.0.0.1:${PORT}/api/health" >/dev/null 2>&1; then
      open "http://127.0.0.1:${PORT}/"
      exit 0
    fi
    sleep 0.25
  done
) &

if [ -x ".venv/bin/python" ]; then
  PY=".venv/bin/python"
else
  PY="$(command -v python3)"
fi

echo "$$" > "$PID_FILE"
trap 'rm -f "$PID_FILE"' EXIT
exec "$PY" server.py
