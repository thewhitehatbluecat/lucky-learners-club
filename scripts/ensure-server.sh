#!/bin/zsh
set -eu

export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.local/share/pnpm:$HOME/Library/pnpm:/usr/bin:/bin:/usr/sbin:/sbin"

SCRIPT_DIR="${0:A:h}"
APP_DIR="${LLC_APP_DIR:-${SCRIPT_DIR:h}}"
PORT="${PORT:-3000}"
URL="http://127.0.0.1:${PORT}"
LOG_DIR="${APP_DIR}/data"
LOG_FILE="${LOG_DIR}/app-server.log"
PID_FILE="${LOG_DIR}/app-server.pid"

mkdir -p "${LOG_DIR}"
cd "${APP_DIR}"

server_ready() {
  curl -sf --max-time 2 "${URL}/" >/dev/null 2>&1
}

needs_build() {
  [[ ! -f ".next/BUILD_ID" ]] && return 0
  local watch_paths=()
  for p in src public package.json next.config.ts; do
    [[ -e "${p}" ]] && watch_paths+=("${p}")
  done
  [[ ${#watch_paths[@]} -eq 0 ]] && return 1
  local newer
  newer="$(find "${watch_paths[@]}" -newer ".next/BUILD_ID" -print -quit 2>/dev/null || true)"
  [[ -n "${newer}" ]]
}

if ! server_ready; then
  if needs_build; then
    pnpm build >>"${LOG_FILE}" 2>&1
  fi

  SERVER_PID="$(PORT="${PORT}" LOG_FILE="${LOG_FILE}" node -e '
    const fs = require("fs");
    const { spawn } = require("child_process");
    const out = fs.openSync(process.env.LOG_FILE, "a");
    const child = spawn("pnpm", ["exec", "next", "start", "--port", process.env.PORT], {
      detached: true,
      stdio: ["ignore", out, out],
    });
    child.unref();
    process.stdout.write(String(child.pid));
  ')"
  echo "${SERVER_PID}" > "${PID_FILE}"

  ready=0
  for _ in {1..120}; do
    if server_ready; then
      ready=1
      break
    fi
    sleep 0.25
  done

  if [[ "${ready}" -ne 1 ]]; then
    exit 1
  fi
fi

# Pre-warm local QwenTTS in the background (starts mlx_audio.server + loads the voice model)
curl -sf --max-time 5 "${URL}/api/tts?warm=1" >/dev/null 2>&1 &
exit 0
