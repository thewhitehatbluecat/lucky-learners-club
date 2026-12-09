#!/bin/zsh
set -euo pipefail

SCRIPT_DIR="${0:A:h}"
APP_DIR="${LLC_APP_DIR:-${SCRIPT_DIR:h}}"
TARGET_APP="${1:-/Applications/Local Learners Club.app}"
SWIFT_SRC="${APP_DIR}/scripts/macos-app/LocalLearnersClubApp.swift"
BRAND_ICON="${APP_DIR}/public/brand/app-icon-macos.png"
if [[ ! -f "${BRAND_ICON}" ]]; then
  BRAND_ICON="${APP_DIR}/public/brand/app-icon.png"
fi
TMP_DIR="$(mktemp -d)"
cleanup() { rm -rf "${TMP_DIR}"; }
trap cleanup EXIT

chmod +x "${APP_DIR}/scripts/ensure-server.sh" "${APP_DIR}/scripts/launch-app.sh"

# Build fresh .app bundle directory structure (replaces old AppleScript/Chrome launcher)
rm -rf "${TARGET_APP}"
mkdir -p "${TARGET_APP}/Contents/MacOS" "${TARGET_APP}/Contents/Resources"

# Compile native standalone macOS WKWebView application binary
swiftc -O -parse-as-library \
  -framework ApplicationServices \
  -framework Cocoa \
  -framework WebKit \
  -framework Carbon \
  -framework Vision \
  -framework ImageIO \
  "${SWIFT_SRC}" \
  -o "${TARGET_APP}/Contents/MacOS/LocalLearnersClub"

chmod +x "${TARGET_APP}/Contents/MacOS/LocalLearnersClub"

# Build multi-resolution macOS .icns from public/brand/app-icon.png
if [[ ! -f "${BRAND_ICON}" ]]; then
  echo "Missing ${BRAND_ICON}" >&2
  exit 1
fi

BASE_PNG="${TMP_DIR}/icon_1024.png"
cp "${BRAND_ICON}" "${BASE_PNG}"

ICONSET="${TMP_DIR}/AppIcon.iconset"
mkdir -p "${ICONSET}"
for sz in 16 32 128 256 512; do
  sips -z "${sz}" "${sz}" "${BASE_PNG}" --out "${ICONSET}/icon_${sz}x${sz}.png" >/dev/null
  double=$((sz * 2))
  if [[ "${double}" -eq 1024 ]]; then
    cp "${BASE_PNG}" "${ICONSET}/icon_${sz}x${sz}@2x.png"
  else
    sips -z "${double}" "${double}" "${BASE_PNG}" --out "${ICONSET}/icon_${sz}x${sz}@2x.png" >/dev/null
  fi
done

iconutil -c icns "${ICONSET}" -o "${TARGET_APP}/Contents/Resources/AppIcon.icns"

# Bundle splash video and HTML for the cold-boot WKWebView loading screen
LOADING_VIDEO="${APP_DIR}/public/brand/loading-lucky.mp4"
if [[ -f "${LOADING_VIDEO}" ]]; then
  cp "${LOADING_VIDEO}" "${TARGET_APP}/Contents/Resources/loading-lucky.mp4"
fi

cat > "${TARGET_APP}/Contents/Resources/splash.html" <<'SPLASH'
<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    html, body {
      margin: 0; padding: 0; height: 100%;
      background: #f3faf6;
      color: #1c3125;
      font-family: "SF Pro Rounded", -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif;
      display: grid; place-items: center;
      -webkit-font-smoothing: antialiased;
      user-select: none;
    }
    .card {
      text-align: center;
      background: #ffffff;
      border: 1px solid #c9e6d4;
      border-radius: 18px;
      box-shadow: 0 12px 32px rgba(45, 116, 79, 0.12);
      width: min(520px, calc(100vw - 32px));
      padding: 12px 12px 0;
      box-sizing: border-box;
      overflow: hidden;
    }
    .video-wrap {
      position: relative;
      width: 100%;
      aspect-ratio: 16 / 9;
      border-radius: 14px;
      background: #141916;
      overflow: hidden;
    }
    .video-wrap::after {
      content: "";
      position: absolute;
      inset: 0;
      pointer-events: none;
      border-radius: inherit;
      backdrop-filter: blur(10px);
      -webkit-backdrop-filter: blur(10px);
      mask-image: radial-gradient(ellipse 76% 74% at 50% 50%, transparent 58%, black 100%);
      -webkit-mask-image: radial-gradient(ellipse 76% 74% at 50% 50%, transparent 58%, black 100%);
      box-shadow: inset 0 0 26px 12px #ffffff;
    }
    video {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
    .footer {
      padding: 16px 14px 20px;
    }
    h2 { margin: 0 0 6px; font-size: 18px; font-weight: 700; letter-spacing: -0.01em; color: #1c3125; }
    p { margin: 0; font-size: 13.5px; color: #527360; line-height: 1.5; }
    .bar {
      margin-top: 14px; height: 4px; border-radius: 99px;
      background: #edf7f1; overflow: hidden; position: relative;
    }
    .bar::after {
      content: ""; position: absolute; inset: 0; width: 42%;
      background: #3d9265;
      border-radius: 99px;
      animation: slide 1.1s ease-in-out infinite alternate;
    }
    @keyframes slide {
      from { transform: translateX(0%); }
      to { transform: translateX(138%); }
    }
  </style>
</head>
<body>
  <div class="card">
    <div class="video-wrap">
      <video src="loading-lucky.mp4" autoplay loop muted playsinline></video>
    </div>
    <div class="footer">
      <h2>Opening Local Learners Club…</h2>
      <p id="msg">Setting up your study studio &amp; local AI buddy.</p>
      <div class="bar"></div>
    </div>
  </div>
</body>
</html>
SPLASH

# Write native macOS Info.plist
cat > "${TARGET_APP}/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>en</string>
  <key>CFBundleDisplayName</key>
  <string>Local Learners Club</string>
  <key>CFBundleExecutable</key>
  <string>LocalLearnersClub</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundleIdentifier</key>
  <string>com.lifelonglearner.app</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>Local Learners Club</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>2.4.0</string>
  <key>CFBundleVersion</key>
  <string>240</string>
  <key>LSMinimumSystemVersion</key>
  <string>13.0</string>
  <key>NSMicrophoneUsageDescription</key>
  <string>Local Learners Club records meetings and audio on-device for 100% local transcription and AI note summaries.</string>
  <key>NSScreenCaptureUsageDescription</key>
  <string>Local Learners Club captures selected screen regions on-device using Apple Vision OCR to read text aloud with local QwenTTS.</string>
  <key>NSServices</key>
  <array>
    <dict>
      <key>NSMenuItem</key>
      <dict>
        <key>default</key>
        <string>Read Aloud with Local Learners Club</string>
      </dict>
      <key>NSMessage</key>
      <string>readAloudService</string>
      <key>NSPortName</key>
      <string>LocalLearnersClub</string>
      <key>NSSendTypes</key>
      <array>
        <string>NSStringPboardType</string>
        <string>public.utf8-plain-text</string>
        <string>public.png</string>
        <string>public.tiff</string>
      </array>
    </dict>
  </array>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>NSSupportsAutomaticGraphicsSwitching</key>
  <true/>
  <key>NSAppTransportSecurity</key>
  <dict>
    <key>NSAllowsLocalNetworking</key>
    <true/>
    <key>NSAllowsArbitraryLoadsInWebContent</key>
    <true/>
  </dict>
</dict>
</plist>
PLIST

/usr/bin/plutil -replace LLCAppDir -string "${APP_DIR}" "${TARGET_APP}/Contents/Info.plist"

echo -n "APPL????" > "${TARGET_APP}/Contents/PkgInfo"

# Prefer a stable code-signing identity from the Keychain so macOS Screen Recording
# permission persists across rebuilds; fall back to ad-hoc signing and clear any stale
# old-CDHash ScreenCapture entry so System Settings never gets stuck with a zombie toggle.
SIGN_IDENTITY="${MAC_CODESIGN_IDENTITY:-}"
if [[ -z "${SIGN_IDENTITY}" ]]; then
  SIGN_IDENTITY="$(security find-identity -v -p codesigning 2>/dev/null | sed -n 's/.*"\([^"]*\)".*/\1/p' | head -n 1 || true)"
fi

if [[ -n "${SIGN_IDENTITY}" ]]; then
  codesign --force --deep --sign "${SIGN_IDENTITY}" "${TARGET_APP}" >/dev/null 2>&1 || true
  echo "Signed ${TARGET_APP} with identity: ${SIGN_IDENTITY}"
else
  codesign --force --deep --sign - "${TARGET_APP}" >/dev/null 2>&1 || true
  # Clear stale CDHash-pinned ScreenCapture TCC record so fresh approval sticks cleanly
  tccutil reset ScreenCapture com.lifelonglearner.app >/dev/null 2>&1 || true
fi

touch "${TARGET_APP}"
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "${TARGET_APP}" >/dev/null 2>&1 || true
echo "Installed standalone native macOS app at ${TARGET_APP}"
