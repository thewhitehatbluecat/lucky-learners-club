#!/bin/zsh
set -eu

SCRIPT_DIR="${0:A:h}"
APP_DIR="${LLC_APP_DIR:-${SCRIPT_DIR:h}}"
TARGET_APP="/Applications/Local Learners Club.app"

chmod +x "${APP_DIR}/scripts/ensure-server.sh" "${APP_DIR}/scripts/install-mac-app.sh"

# Ensure local Next.js server + QwenTTS warm-up are running
"${APP_DIR}/scripts/ensure-server.sh"

# Install standalone native macOS app if not yet built
if [[ ! -x "${TARGET_APP}/Contents/MacOS/LocalLearnersClub" ]]; then
  "${APP_DIR}/scripts/install-mac-app.sh" "${TARGET_APP}"
fi

# Launch the dedicated native Local Learners Club macOS window (never opens Chrome or external browsers)
open -a "${TARGET_APP}"
