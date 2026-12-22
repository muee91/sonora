#!/bin/zsh
PID_FILE="$HOME/Library/Logs/Sonora.pid"
LEGACY_PID_FILE="$HOME/Library/Logs/GeminiVoiceStudio.pid"
PORT=8788
REMOTE_PORT="${REMOTE_PORT:-8799}"
BREEZE_PORT="${BREEZE_PORT:-17868}"
SFX_PORT="${SFX_PORT:-17869}"
AUDIOCPP_ADDON_PORT="${AUDIOCPP_ADDON_PORT:-17871}"
LOCAL_LLM_PORT="${LOCAL_LLM_PORT:-17872}"
FLASH_PORT="${FLASH_PORT:-23861}"

stop_pid_if_matches() {
  local pid="$1"
  local pattern="$2"
  local label="$3"
  [ -z "$pid" ] && return 0
  if ! kill -0 "$pid" 2>/dev/null; then
    return 0
  fi
  local cmd
  cmd="$(ps -o command= -p "$pid" 2>/dev/null || true)"
  if [ -n "$pattern" ] && [[ "$cmd" != *"$pattern"* ]]; then
    return 0
  fi
  kill "$pid" 2>/dev/null || true
  echo "Stopped ${label} (PID ${pid})."
}

for pf in "$PID_FILE" "$LEGACY_PID_FILE"; do
  if [ -f "$pf" ]; then
    PID="$(cat "$pf" 2>/dev/null | tr -d '[:space:]')"
    stop_pid_if_matches "$PID" "server.py" "Sonora"
    rm -f "$pf"
  fi
done

stop_listening_port() {
  local port="$1"
  local pattern="$2"
  local label="$3"
  local raw_pids
  raw_pids="$(lsof -tiTCP:${port} -sTCP:LISTEN 2>/dev/null || true)"
  [ -z "$raw_pids" ] && return 0
  local pid
  for pid in ${(f)raw_pids}; do
    stop_pid_if_matches "$pid" "$pattern" "$label (port ${port})"
  done
}

stop_listening_port "$PORT" "server.py" "Sonora"
stop_listening_port "$REMOTE_PORT" "server.py" "Sonora Remote Control"
# Give FastAPI shutdown hook a moment to stop managed child engines cleanly
sleep 0.5
stop_listening_port "$BREEZE_PORT" "audiocpp_server" "Breeze-TTS-2 engine"
stop_listening_port "$SFX_PORT" "sfx_worker.py" "Stable Audio SFX worker"
stop_listening_port "$AUDIOCPP_ADDON_PORT" "audiocpp_server" "audio.cpp Addons engine"
stop_listening_port "$LOCAL_LLM_PORT" "llama-server" "Local LLM (Qwen3.5-4B) engine"
stop_listening_port "$FLASH_PORT" "serve --port" "ACE Native (Flash) engine"
