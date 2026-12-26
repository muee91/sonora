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

if [ -x ".venv/bin/python" ]; then
  PY=".venv/bin/python"
else
  PY="$(command -v python3)"
fi

"$PY" server.py &
SERVER_PID=$!
echo "$SERVER_PID" > "$PID_FILE"

cleanup() {
  if [ -n "${OPENER_PID:-}" ]; then
    kill "$OPENER_PID" >/dev/null 2>&1 || true
  fi
  if [ -n "${SERVER_PID:-}" ] && kill -0 "$SERVER_PID" >/dev/null 2>&1; then
    kill -TERM "$SERVER_PID" >/dev/null 2>&1 || true
    wait "$SERVER_PID" >/dev/null 2>&1 || true
  fi
  rm -f "$PID_FILE"
}
trap cleanup INT TERM
trap 'rm -f "$PID_FILE"' EXIT

(
  # Wait up to 30s for cold startup, exiting early if the server process dies.
  for _ in {1..120}; do
    if ! kill -0 "$SERVER_PID" >/dev/null 2>&1; then
      exit 0
    fi
    if curl -fsS --noproxy '*' "http://127.0.0.1:${PORT}/api/health" >/dev/null 2>&1; then
      open "http://127.0.0.1:${PORT}/"
      exit 0
    fi
    sleep 0.25
  done
) &
OPENER_PID=$!

wait "$SERVER_PID"
