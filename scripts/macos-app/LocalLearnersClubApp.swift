import ApplicationServices
import Carbon.HIToolbox
import Cocoa
import ImageIO
import Vision
import WebKit

private let kAppTitle = "Local Learners Club"
private let kStudioOriginHost1 = "127.0.0.1"
private let kStudioOriginHost2 = "localhost"
private let kStudioPort = 3000
private let kStudioURL = URL(string: "http://127.0.0.1:\(kStudioPort)/")!
private let kReaderURL = URL(string: "http://127.0.0.1:\(kStudioPort)/reader")!
private let kCaptureAPIURL = URL(string: "http://127.0.0.1:\(kStudioPort)/api/reader/capture")!
private let kAppDir: String = {
  if let envDir = ProcessInfo.processInfo.environment["LLC_APP_DIR"], !envDir.isEmpty {
    return envDir
  }
  if let plistDir = Bundle.main.object(forInfoDictionaryKey: "LLCAppDir") as? String, !plistDir.isEmpty {
    return plistDir
  }
  return FileManager.default.currentDirectoryPath
}()
private let kEnsureServerScript = "\(kAppDir)/scripts/ensure-server.sh"

// Carbon global hotkey signature ("LLCR") & IDs:
// 1 = Option + Command + X (Crosshair Screen Capture + OCR)
// 2 = Control + Command + S (Speak Highlighted Text)
private let kHotKeySignature: OSType = 0x4C4C4352
private let kHotKeyCaptureID: UInt32 = 1
private let kHotKeySpeakSelectionID: UInt32 = 2

private let kBlobDownloadBridgeJS = """
(function() {
  if (window.__llcNativeBridgeInstalled) return;
  window.__llcNativeBridgeInstalled = true;
  document.addEventListener('click', function(e) {
    var el = e.target;
    while (el && el.tagName !== 'A') el = el.parentElement;
    if (!el) return;
    var href = el.getAttribute('href') || '';
    var downloadName = el.getAttribute('download');
    if (downloadName !== null && href.indexOf('blob:') === 0 && window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.llcDownload) {
      e.preventDefault();
      fetch(href)
        .then(function(r) { return r.blob(); })
        .then(function(blob) {
          var reader = new FileReader();
          reader.onloadend = function() {
            var res = String(reader.result || '');
            var comma = res.indexOf(',');
            var b64 = comma >= 0 ? res.slice(comma + 1) : '';
            window.webkit.messageHandlers.llcDownload.postMessage({
              filename: downloadName || 'download.md',
              base64: b64
            });
          };
          reader.readAsDataURL(blob);
        })
        .catch(function() {});
    }
  }, true);
})();
"""

private let kSplashHTML = """
<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    html, body {
      margin: 0; padding: 0; height: 100%;
      background: #f4fbf6;
      background-image:
        radial-gradient(circle at 12% 10%, rgba(182, 234, 200, 0.42), transparent 42%),
        radial-gradient(circle at 88% 12%, rgba(203, 242, 216, 0.36), transparent 40%);
      color: #1f3328;
      font-family: "SF Pro Rounded", -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif;
      display: grid; place-items: center;
      -webkit-font-smoothing: antialiased;
      user-select: none;
    }
    .card {
      text-align: center;
      padding: 36px 42px;
      background: #ffffff;
      border: 1.5px solid #cde6d6;
      border-radius: 22px;
      box-shadow: 0 16px 42px rgba(64, 138, 96, 0.12);
      max-width: 410px;
    }
    .spark {
      width: 58px; height: 58px; margin: 0 auto 14px;
      border-radius: 16px;
      background: linear-gradient(135deg, #6cc293, #4ea878);
      box-shadow: 0 6px 18px rgba(78, 168, 120, 0.3);
      display: grid; place-items: center;
    }
    h2 { margin: 0 0 6px; font-size: 19px; font-weight: 700; letter-spacing: -0.01em; color: #1f3328; }
    p { margin: 0; font-size: 13.5px; color: #5b7867; line-height: 1.5; }
    .bar {
      margin-top: 18px; height: 4px; border-radius: 99px;
      background: #dff2e6; overflow: hidden; position: relative;
    }
    .bar::after {
      content: ""; position: absolute; inset: 0; width: 42%;
      background: linear-gradient(90deg, #6cc293, #9be2b8, #4ea878);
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
    <div class="spark">
      <svg width="36" height="36" viewBox="0 0 64 64" fill="none">
        <path d="M16 29C16 18.8 23.2 12.5 32 12.5C40.8 12.5 48 18.8 48 29" stroke="#ff6b57" stroke-width="3.8" stroke-linecap="round"/>
        <rect x="12.5" y="24" width="5.8" height="11.5" rx="2.9" fill="#ff6b57"/>
        <rect x="45.7" y="24" width="5.8" height="11.5" rx="2.9" fill="#ff6b57"/>
        <path d="M19 26C19 20 23.5 17.5 32 17.5C40.5 17.5 45 20 45 26V42C45 46 40 49 32 49C24 49 19 46 19 42V26Z" fill="#a594ff"/>
        <circle cx="26.5" cy="28.5" r="6" fill="#fff7e6"/>
        <circle cx="37.5" cy="28.5" r="6" fill="#fff7e6"/>
        <circle cx="26.8" cy="28.8" r="3.2" fill="#3d2618"/>
        <circle cx="37.2" cy="28.8" r="3.2" fill="#3d2618"/>
        <circle cx="27.8" cy="27.7" r="1.1" fill="#ffffff"/>
        <circle cx="38.2" cy="27.7" r="1.1" fill="#ffffff"/>
        <path d="M30.2 31.2L32 34.4L33.8 31.2Z" fill="#d97736"/>
        <path d="M32 35.2L33.2 38L36 39.2L33.2 40.4L32 43.2L30.8 40.4L28 39.2L30.8 38L32 35.2Z" fill="#ffd43b"/>
        <path d="M32 51.5C26.5 48.2 20 47.4 14.5 48.8L17 39.8C22.4 38.8 27.6 39.8 32 43V51.5Z" fill="#fffdf7" stroke="#f59e0b" stroke-width="1.4" stroke-linejoin="round"/>
        <path d="M32 51.5C37.5 48.2 44 47.4 49.5 48.8L47 39.8C41.6 38.8 36.4 39.8 32 43V51.5Z" fill="#fef3c7" stroke="#f59e0b" stroke-width="1.4" stroke-linejoin="round"/>
      </svg>
    </div>
    <h2>Opening Local Learners Club…</h2>
    <p id="msg">Setting up your study studio &amp; local AI buddy.</p>
    <div class="bar"></div>
  </div>
</body>
</html>
"""

// MARK: - On-Device Apple Vision OCR (Paragraph-Aware Reading Order)

private struct OcrBox {
  let text: String
  let minX: CGFloat
  let topY: CGFloat // 0 = top of image, 1 = bottom
  let height: CGFloat
}

private func recognizeTextFromImageData(_ imageData: Data) -> String {
  guard let source = CGImageSourceCreateWithData(imageData as CFData, nil) else {
    return ""
  }

  // Downscale oversized 2x/3x Retina captures to <= 1600px max edge for ~3-4x faster
  // Apple Vision OCR (~120-200ms) with identical text recognition accuracy.
  var cgImage: CGImage?
  if let props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
     let pixelW = props[kCGImagePropertyPixelWidth] as? Int,
     let pixelH = props[kCGImagePropertyPixelHeight] as? Int,
     max(pixelW, pixelH) > 1600 {
    let opts: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceThumbnailMaxPixelSize: 1600,
      kCGImageSourceCreateThumbnailWithTransform: true,
    ]
    cgImage = CGImageSourceCreateThumbnailAtIndex(source, 0, opts as CFDictionary)
  }
  if cgImage == nil {
    cgImage = CGImageSourceCreateImageAtIndex(source, 0, nil)
  }
  guard let image = cgImage else {
    return ""
  }

  let request = VNRecognizeTextRequest()
  request.recognitionLevel = .accurate
  request.usesLanguageCorrection = true
  request.recognitionLanguages = ["en-US", "zh-Hans"]
  if #available(macOS 13.0, *) {
    request.revision = VNRecognizeTextRequestRevision3
  }

  let handler = VNImageRequestHandler(cgImage: image, options: [:])
  do {
    try handler.perform([request])
  } catch {
    return ""
  }

  guard let observations = request.results, !observations.isEmpty else {
    return ""
  }

  var boxes: [OcrBox] = []
  for obs in observations {
    guard let candidate = obs.topCandidates(1).first else { continue }
    let trimmed = candidate.string.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmed.isEmpty { continue }
    let bb = obs.boundingBox
    // Vision origin is bottom-left; convert vertical center into top-down [0..1] space
    let topMidY = 1.0 - (bb.origin.y + bb.height * 0.5)
    boxes.append(OcrBox(text: trimmed, minX: bb.origin.x, topY: topMidY, height: max(0.008, bb.height)))
  }

  if boxes.isEmpty { return "" }

  // Sort top-to-bottom, left-to-right, and cluster into visual lines
  boxes.sort { a, b in
    if abs(a.topY - b.topY) > 0.004 { return a.topY < b.topY }
    return a.minX < b.minX
  }

  struct VisualLine {
    var midY: CGFloat
    var maxH: CGFloat
    var items: [OcrBox]
  }

  var lines: [VisualLine] = []
  for box in boxes {
    if let lastIdx = lines.indices.last {
      let refH = max(lines[lastIdx].maxH, box.height)
      if abs(box.topY - lines[lastIdx].midY) <= refH * 0.55 {
        lines[lastIdx].items.append(box)
        lines[lastIdx].maxH = refH
        continue
      }
    }
    lines.append(VisualLine(midY: box.topY, maxH: box.height, items: [box]))
  }

  // Reconstruct clean paragraphs (merging wrapped lines and soft end-of-line hyphens)
  var paragraphs: [String] = []
  var currentPara = ""
  var prevLineY: CGFloat?
  var prevLineH: CGFloat = 0.02

  for line in lines {
    let ordered = line.items.sorted { $0.minX < $1.minX }
    let lineText = ordered.map { $0.text }.joined(separator: " ").trimmingCharacters(in: .whitespacesAndNewlines)
    if lineText.isEmpty { continue }

    if let py = prevLineY {
      let dy = line.midY - py
      let refH = max(prevLineH, line.maxH)
      let isParagraphBreak = dy > refH * 1.65

      if isParagraphBreak {
        if !currentPara.isEmpty {
          paragraphs.append(currentPara)
          currentPara = ""
        }
        currentPara = lineText
      } else if currentPara.hasSuffix("-"),
                currentPara.count >= 3,
                let firstChar = lineText.first,
                firstChar.isLowercase {
        // Stitch PDF/book soft line-wrap hyphenation ("exam-" + "ple" -> "example")
        currentPara.removeLast()
        currentPara += lineText
      } else if currentPara.isEmpty {
        currentPara = lineText
      } else {
        currentPara += " " + lineText
      }
    } else {
      currentPara = lineText
    }

    prevLineY = line.midY
    prevLineH = line.maxH
  }

  if !currentPara.isEmpty {
    paragraphs.append(currentPara)
  }

  return paragraphs.joined(separator: "\n\n")
}

// MARK: - Carbon Global Hotkey Callback

private func llcGlobalHotKeyHandler(
  _ nextHandler: EventHandlerCallRef?,
  _ event: EventRef?,
  _ userData: UnsafeMutableRawPointer?
) -> OSStatus {
  guard let event = event else { return OSStatus(eventNotHandledErr) }
  var hotKeyID = EventHotKeyID()
  let status = GetEventParameter(
    event,
    EventParamName(kEventParamDirectObject),
    EventParamType(typeEventHotKeyID),
    nil,
    MemoryLayout<EventHotKeyID>.size,
    nil,
    &hotKeyID
  )
  if status == noErr && hotKeyID.signature == kHotKeySignature {
    if hotKeyID.id == kHotKeyCaptureID {
      DispatchQueue.main.async {
        AppDelegate.shared?.triggerScreenCaptureRead(nil)
      }
      return noErr
    }
    if hotKeyID.id == kHotKeySpeakSelectionID {
      DispatchQueue.main.async {
        AppDelegate.shared?.triggerSpeakHighlightedText(nil)
      }
      return noErr
    }
  }
  return OSStatus(eventNotHandledErr)
}

// MARK: - Accessibility Highlight Reader Helpers

private func readSelectedTextViaAccessibility() -> String? {
  let systemWide = AXUIElementCreateSystemWide()
  var focusedRef: CFTypeRef?
  let focusErr = AXUIElementCopyAttributeValue(
    systemWide,
    kAXFocusedUIElementAttribute as CFString,
    &focusedRef
  )
  guard focusErr == .success, let focused = focusedRef else {
    return nil
  }

  let focusedElement = focused as! AXUIElement
  var selectedRef: CFTypeRef?
  let selErr = AXUIElementCopyAttributeValue(
    focusedElement,
    kAXSelectedTextAttribute as CFString,
    &selectedRef
  )
  if selErr == .success, let selected = selectedRef as? String {
    let trimmed = selected.trimmingCharacters(in: .whitespacesAndNewlines)
    if !trimmed.isEmpty {
      return trimmed
    }
  }
  return nil
}

private func sendSyntheticCommandC() {
  guard let source = CGEventSource(stateID: .combinedSessionState) else { return }
  let keyCode = CGKeyCode(kVK_ANSI_C)
  if let keyDown = CGEvent(keyboardEventSource: source, virtualKey: keyCode, keyDown: true),
     let keyUp = CGEvent(keyboardEventSource: source, virtualKey: keyCode, keyDown: false) {
    keyDown.flags = .maskCommand
    keyUp.flags = .maskCommand
    keyDown.post(tap: .cghidEventTap)
    keyUp.post(tap: .cghidEventTap)
  }
}

// MARK: - Main Application Delegate

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
  static weak var shared: AppDelegate?

  private var window: NSWindow!
  private var webView: WKWebView!
  private var currentZoom: CGFloat = 1.0

  // Global hotkeys + macOS Menu Bar status item + background audio activity guard
  private var hotKeyRef: EventHotKeyRef?
  private var selectionHotKeyRef: EventHotKeyRef?
  private var hotKeyHandlerRef: EventHandlerRef?
  private var statusItem: NSStatusItem!
  private var statusLabelItem: NSMenuItem!
  private var captureMenuItem: NSMenuItem!
  private var speakSelectionMenuItem: NSMenuItem!
  private var readClipboardMenuItem: NSMenuItem!
  private var permissionMenuItem: NSMenuItem!
  private var accessibilityMenuItem: NSMenuItem!
  private var pauseResumeMenuItem: NSMenuItem!
  private var stopMenuItem: NSMenuItem!

  private var isCapturingScreen = false
  private var readerPlaying = false
  private var readerPaused = false
  private var readerGenerating = false
  private var readerTitle = ""
  private var statusNoticeOverride: String?
  private var keepAliveActivity: NSObjectProtocol?
  private var bgAudioActivity: NSObjectProtocol?

  func applicationDidFinishLaunching(_ notification: Notification) {
    AppDelegate.shared = self
    // Prevent macOS App Nap from throttling the global ⌥⌘X hotkey or background WKWebView
    // while still permitting normal idle system sleep.
    keepAliveActivity = ProcessInfo.processInfo.beginActivity(
      options: [.userInitiatedAllowingIdleSystemSleep],
      reason: "Global ⌥⌘X screen reader hotkey responsiveness"
    )
    if let iconPath = Bundle.main.path(forResource: "AppIcon", ofType: "icns"),
       let iconImg = NSImage(contentsOfFile: iconPath) {
      NSApp.applicationIconImage = iconImg
    }
    NSApp.servicesProvider = self
    NSUpdateDynamicServices()
    setupMainMenu()
    setupStatusBarItem()
    setupMainWindow()
    registerGlobalCaptureHotKey()
    NSApp.activate(ignoringOtherApps: true)
    bootServerAndLoadStudio()
  }

  func applicationWillTerminate(_ notification: Notification) {
    if let hk = hotKeyRef {
      UnregisterEventHotKey(hk)
      hotKeyRef = nil
    }
    if let selHk = selectionHotKeyRef {
      UnregisterEventHotKey(selHk)
      selectionHotKeyRef = nil
    }
    if let handler = hotKeyHandlerRef {
      RemoveEventHandler(handler)
      hotKeyHandlerRef = nil
    }
    if let keepAlive = keepAliveActivity {
      ProcessInfo.processInfo.endActivity(keepAlive)
      keepAliveActivity = nil
    }
    updateBackgroundAudioActivity(active: false)
  }

  func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
    if !flag, let win = window {
      win.makeKeyAndOrderFront(nil)
    }
    return true
  }

  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
    return false
  }

  // MARK: - Global Hotkeys (⌥⌘X Screen Capture + ⌃⌘S Speak Highlighted Text)

  private func registerGlobalCaptureHotKey() {
    var eventSpec = EventTypeSpec(
      eventClass: OSType(kEventClassKeyboard),
      eventKind: UInt32(kEventHotKeyPressed)
    )
    InstallEventHandler(
      GetApplicationEventTarget(),
      llcGlobalHotKeyHandler,
      1,
      &eventSpec,
      nil,
      &hotKeyHandlerRef
    )

    let captureHotKeyID = EventHotKeyID(signature: kHotKeySignature, id: kHotKeyCaptureID)
    let captureModifiers = UInt32(optionKey | cmdKey)
    RegisterEventHotKey(
      UInt32(kVK_ANSI_X),
      captureModifiers,
      captureHotKeyID,
      GetApplicationEventTarget(),
      0,
      &hotKeyRef
    )

    let selectionHotKeyID = EventHotKeyID(signature: kHotKeySignature, id: kHotKeySpeakSelectionID)
    let selectionModifiers = UInt32(controlKey | cmdKey)
    RegisterEventHotKey(
      UInt32(kVK_ANSI_S),
      selectionModifiers,
      selectionHotKeyID,
      GetApplicationEventTarget(),
      0,
      &selectionHotKeyRef
    )
  }

  // MARK: - macOS Menu Bar Status Item

  private func setupStatusBarItem() {
    statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
    if let button = statusItem.button {
      button.toolTip = "Local Learners Club — Screen (⌥⌘X) & Highlighted Text (⌃⌘S) Reader"
    }

    let menu = NSMenu()
    menu.autoenablesItems = false

    statusLabelItem = NSMenuItem(title: "Idle · ⌥⌘X Capture · ⌃⌘S Speak Highlighted", action: nil, keyEquivalent: "")
    statusLabelItem.isEnabled = false
    menu.addItem(statusLabelItem)
    menu.addItem(NSMenuItem.separator())

    captureMenuItem = NSMenuItem(
      title: "Capture & Read Screen Text",
      action: #selector(triggerScreenCaptureRead(_:)),
      keyEquivalent: "x"
    )
    captureMenuItem.keyEquivalentModifierMask = [.option, .command]
    captureMenuItem.target = self
    menu.addItem(captureMenuItem)

    speakSelectionMenuItem = NSMenuItem(
      title: "Speak Highlighted Text",
      action: #selector(triggerSpeakHighlightedText(_:)),
      keyEquivalent: "s"
    )
    speakSelectionMenuItem.keyEquivalentModifierMask = [.control, .command]
    speakSelectionMenuItem.target = self
    menu.addItem(speakSelectionMenuItem)

    readClipboardMenuItem = NSMenuItem(
      title: "Read Clipboard Text / Image",
      action: #selector(readClipboardNow(_:)),
      keyEquivalent: ""
    )
    readClipboardMenuItem.target = self
    menu.addItem(readClipboardMenuItem)

    permissionMenuItem = NSMenuItem(
      title: "Open Screen Recording Settings…",
      action: #selector(openScreenRecordingSettings(_:)),
      keyEquivalent: ""
    )
    permissionMenuItem.target = self
    menu.addItem(permissionMenuItem)

    accessibilityMenuItem = NSMenuItem(
      title: "Enable Accessibility for ⌃⌘S Highlight Reader…",
      action: #selector(openAccessibilitySettings(_:)),
      keyEquivalent: ""
    )
    accessibilityMenuItem.target = self
    menu.addItem(accessibilityMenuItem)

    menu.addItem(NSMenuItem.separator())

    pauseResumeMenuItem = NSMenuItem(
      title: "Pause Reading",
      action: #selector(toggleReaderPauseFromMenuBar(_:)),
      keyEquivalent: ""
    )
    pauseResumeMenuItem.target = self
    pauseResumeMenuItem.isEnabled = false
    menu.addItem(pauseResumeMenuItem)

    stopMenuItem = NSMenuItem(
      title: "Stop Reading",
      action: #selector(stopReaderFromMenuBar(_:)),
      keyEquivalent: ""
    )
    stopMenuItem.target = self
    stopMenuItem.isEnabled = false
    menu.addItem(stopMenuItem)

    menu.addItem(NSMenuItem.separator())

    let openReaderItem = NSMenuItem(
      title: "Show Reader Window",
      action: #selector(showReaderWindow(_:)),
      keyEquivalent: ""
    )
    openReaderItem.target = self
    menu.addItem(openReaderItem)

    let openHomeItem = NSMenuItem(
      title: "Show Studio Home",
      action: #selector(showStudioHomeWindow(_:)),
      keyEquivalent: ""
    )
    openHomeItem.target = self
    menu.addItem(openHomeItem)

    menu.addItem(NSMenuItem.separator())

    let quitItem = NSMenuItem(
      title: "Quit \(kAppTitle)",
      action: #selector(NSApplication.terminate(_:)),
      keyEquivalent: "q"
    )
    menu.addItem(quitItem)

    statusItem.menu = menu
    refreshStatusBarUI()
  }

  private func refreshStatusBarUI() {
    let symbolName: String
    let statusText: String

    if isCapturingScreen {
      symbolName = "viewfinder"
      statusText = "Select text on screen (Esc to cancel)…"
    } else if readerGenerating {
      symbolName = "waveform"
      statusText = "Preparing voice…"
    } else if readerPlaying && readerPaused {
      symbolName = "pause.circle"
      statusText = readerTitle.isEmpty ? "Paused" : "Paused · \(readerTitle)"
    } else if readerPlaying {
      symbolName = "speaker.wave.2.fill"
      statusText = readerTitle.isEmpty ? "Reading aloud…" : "Reading · \(readerTitle)"
    } else if let notice = statusNoticeOverride {
      symbolName = "headphones"
      statusText = notice
    } else {
      symbolName = "headphones"
      statusText = "Idle · ⌥⌘X Capture · ⌃⌘S Speak Highlighted"
    }

    if let button = statusItem?.button {
      if let img = NSImage(systemSymbolName: symbolName, accessibilityDescription: kAppTitle) {
        img.isTemplate = true
        button.image = img
      }
      button.toolTip = "\(kAppTitle) — \(statusText)"
    }

    statusLabelItem?.title = statusText
    captureMenuItem?.isEnabled = !isCapturingScreen
    speakSelectionMenuItem?.isEnabled = !isCapturingScreen
    readClipboardMenuItem?.isEnabled = !isCapturingScreen
    permissionMenuItem?.isHidden = CGPreflightScreenCaptureAccess()
    accessibilityMenuItem?.isHidden = AXIsProcessTrusted()

    let activePlayback = readerPlaying || readerGenerating
    pauseResumeMenuItem?.isEnabled = activePlayback
    pauseResumeMenuItem?.title = readerPaused ? "Resume Reading" : "Pause Reading"
    stopMenuItem?.isEnabled = activePlayback

    updateBackgroundAudioActivity(active: isCapturingScreen || activePlayback)
  }

  private func updateBackgroundAudioActivity(active: Bool) {
    if active {
      if bgAudioActivity == nil {
        bgAudioActivity = ProcessInfo.processInfo.beginActivity(
          options: [.userInitiatedAllowingIdleSystemSleep, .latencyCritical],
          reason: "Local Learners Club background screen-text TTS playback"
        )
      }
    } else if let token = bgAudioActivity {
      ProcessInfo.processInfo.endActivity(token)
      bgAudioActivity = nil
    }
  }

  private func flashTemporaryNotice(_ message: String, seconds: TimeInterval = 5.0) {
    statusNoticeOverride = message
    refreshStatusBarUI()
    DispatchQueue.main.asyncAfter(deadline: .now() + seconds) { [weak self] in
      guard let self = self else { return }
      if self.statusNoticeOverride == message {
        self.statusNoticeOverride = nil
        self.refreshStatusBarUI()
      }
    }
  }

  // MARK: - Background Screen Capture (⌥⌘X), Clipboard Reader & macOS Services

  /// Native macOS Service ("Read Aloud with Local Learners Club").
  @objc func readAloudService(
    _ pboard: NSPasteboard,
    userData: String?,
    error: AutoreleasingUnsafeMutablePointer<NSString?>
  ) {
    if let text = pboard.string(forType: .string)?.trimmingCharacters(in: .whitespacesAndNewlines),
       !text.isEmpty {
      deliverTextForBackgroundReading(text, sourceLabel: "Selected Text")
      return
    }
    if let imgData = pboard.data(forType: .png) ?? pboard.data(forType: .tiff), !imgData.isEmpty {
      ocrAndReadImageData(imgData, sourceLabel: "Screen Capture")
      return
    }
    error.pointee = "No readable text or image was provided." as NSString
  }

  @objc private func openScreenRecordingSettings(_ sender: Any?) {
    CGRequestScreenCaptureAccess()
    if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture") {
      NSWorkspace.shared.open(url)
    }
  }

  @objc private func openAccessibilitySettings(_ sender: Any?) {
    let promptKey = kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String
    _ = AXIsProcessTrustedWithOptions([promptKey: true] as CFDictionary)
    if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility") {
      NSWorkspace.shared.open(url)
    }
  }

  /// Triggered by global ⌃⌘S or Menu Bar — reads the currently highlighted body of text
  /// from Local Learners Club OR any frontmost macOS app (via Accessibility API or
  /// clipboard-preserving ⌘C fallback) and streams it aloud in the background.
  @objc func triggerSpeakHighlightedText(_ sender: Any?) {
    guard !isCapturingScreen else { return }
    statusNoticeOverride = nil

    // Fast path 1: if Local Learners Club itself is active, grab highlighted text directly from WKWebView
    if NSApp.isActive {
      let js = """
      (function() {
        var active = document.activeElement;
        if (active && (active.tagName === 'TEXTAREA' || active.tagName === 'INPUT')) {
          var s = active.selectionStart || 0, e = active.selectionEnd || 0;
          if (e > s) return String(active.value || '').slice(s, e).trim();
        }
        var sel = window.getSelection ? window.getSelection() : null;
        return sel ? String(sel.toString() || '').trim() : '';
      })();
      """
      webView.evaluateJavaScript(js) { [weak self] result, _ in
        guard let self = self else { return }
        if let selected = (result as? String)?.trimmingCharacters(in: .whitespacesAndNewlines),
           !selected.isEmpty {
          self.deliverTextForBackgroundReading(selected, sourceLabel: "Highlighted Text")
        } else {
          NSSound.beep()
          self.flashTemporaryNotice("Highlight text first, then press ⌃⌘S")
        }
      }
      return
    }

    // System-wide path: requires macOS Accessibility permission
    if !AXIsProcessTrusted() {
      let promptKey = kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String
      _ = AXIsProcessTrustedWithOptions([promptKey: true] as CFDictionary)
      NSSound.beep()
      flashTemporaryNotice("Allow Accessibility in System Settings for ⌃⌘S")
      refreshStatusBarUI()
      return
    }

    // Try direct Accessibility selection read first (instant, zero clipboard mutation)
    if let axSelected = readSelectedTextViaAccessibility(), !axSelected.isEmpty {
      deliverTextForBackgroundReading(axSelected, sourceLabel: "Highlighted Text")
      return
    }

    // Fallback for browsers/Electron apps that omit AXSelectedText:
    // snapshot pasteboard -> send synthetic ⌘C -> read copied text -> restore original pasteboard
    let pb = NSPasteboard.general
    let originalChangeCount = pb.changeCount
    var savedItems: [[NSPasteboard.PasteboardType: Data]] = []
    if let existingItems = pb.pasteboardItems {
      for item in existingItems {
        var entry: [NSPasteboard.PasteboardType: Data] = [:]
        for type in item.types {
          if let data = item.data(forType: type) {
            entry[type] = data
          }
        }
        if !entry.isEmpty {
          savedItems.append(entry)
        }
      }
    }

    sendSyntheticCommandC()

    DispatchQueue.global(qos: .userInteractive).async { [weak self] in
      var capturedText = ""
      for _ in 0..<16 {
        Thread.sleep(forTimeInterval: 0.015)
        let currentCount = DispatchQueue.main.sync { NSPasteboard.general.changeCount }
        if currentCount != originalChangeCount {
          capturedText = DispatchQueue.main.sync {
            (NSPasteboard.general.string(forType: .string) ?? "")
              .trimmingCharacters(in: .whitespacesAndNewlines)
          }
          break
        }
      }

      DispatchQueue.main.async {
        guard let self = self else { return }
        // Restore the user's previous clipboard contents if our synthetic copy changed it
        if NSPasteboard.general.changeCount != originalChangeCount {
          let restorePb = NSPasteboard.general
          restorePb.clearContents()
          if !savedItems.isEmpty {
            let restoredObjects: [NSPasteboardItem] = savedItems.map { dict in
              let item = NSPasteboardItem()
              for (type, data) in dict {
                item.setData(data, forType: type)
              }
              return item
            }
            restorePb.writeObjects(restoredObjects)
          }
        }

        if !capturedText.isEmpty {
          self.deliverTextForBackgroundReading(capturedText, sourceLabel: "Highlighted Text")
        } else {
          NSSound.beep()
          self.flashTemporaryNotice("No highlighted text found — select text and press ⌃⌘S")
        }
      }
    }
  }

  /// Triggered by global ⌥⌘X or Menu Bar — launches interactive crosshair screen capture,
  /// runs fast on-device Apple Vision OCR, and immediately streams TTS in the background.
  @objc func triggerScreenCaptureRead(_ sender: Any?) {
    guard !isCapturingScreen else { return }
    isCapturingScreen = true
    statusNoticeOverride = nil
    refreshStatusBarUI()

    let tmpPath = NSTemporaryDirectory() + "llc_screen_capture_\(UUID().uuidString).png"
    let tmpURL = URL(fileURLWithPath: tmpPath)

    DispatchQueue.global(qos: .userInteractive).async { [weak self] in
      defer {
        try? FileManager.default.removeItem(at: tmpURL)
      }

      // Interactive macOS region capture (-i = crosshair selection, -x = silent)
      let capProc = Process()
      capProc.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
      capProc.arguments = ["-i", "-x", tmpPath]
      do {
        try capProc.run()
        capProc.waitUntilExit()
      } catch {
        DispatchQueue.main.async {
          self?.isCapturingScreen = false
          self?.flashTemporaryNotice("Could not launch screencapture.")
        }
        return
      }

      // User pressed Esc or capture produced no image
      guard capProc.terminationStatus == 0,
            let imageData = try? Data(contentsOf: tmpURL),
            !imageData.isEmpty else {
        DispatchQueue.main.async {
          self?.isCapturingScreen = false
          self?.refreshStatusBarUI()
        }
        return
      }

      // Fast on-device Apple Vision OCR (downscales >1600px Retina captures automatically)
      let extractedText = recognizeTextFromImageData(imageData)
        .trimmingCharacters(in: .whitespacesAndNewlines)

      DispatchQueue.main.async {
        guard let self = self else { return }
        self.isCapturingScreen = false
        guard !extractedText.isEmpty else {
          NSSound.beep()
          self.flashTemporaryNotice("No readable text found in selection")
          return
        }
        self.deliverTextForBackgroundReading(extractedText, sourceLabel: "Screen Capture")
      }
    }
  }

  /// Optional Menu Bar action to read text or an image already on the clipboard.
  @objc private func readClipboardNow(_ sender: Any?) {
    guard !isCapturingScreen else { return }
    statusNoticeOverride = nil
    let pb = NSPasteboard.general
    let types = pb.types ?? []

    if (types.contains(.png) || types.contains(.tiff)) && !types.contains(.string),
       let imgData = pb.data(forType: .png) ?? pb.data(forType: .tiff),
       !imgData.isEmpty {
      ocrAndReadImageData(imgData, sourceLabel: "Clipboard Image")
      return
    }
    if let clipText = pb.string(forType: .string)?.trimmingCharacters(in: .whitespacesAndNewlines),
       !clipText.isEmpty {
      deliverTextForBackgroundReading(clipText, sourceLabel: "Clipboard")
      return
    }
    if let imgData = pb.data(forType: .png) ?? pb.data(forType: .tiff), !imgData.isEmpty {
      ocrAndReadImageData(imgData, sourceLabel: "Clipboard Image")
      return
    }
    NSSound.beep()
    flashTemporaryNotice("Clipboard has no text or image")
  }

  private func ocrAndReadImageData(_ imageData: Data, sourceLabel: String) {
    isCapturingScreen = true
    refreshStatusBarUI()

    DispatchQueue.global(qos: .userInteractive).async { [weak self] in
      let extractedText = recognizeTextFromImageData(imageData)
        .trimmingCharacters(in: .whitespacesAndNewlines)

      DispatchQueue.main.async {
        guard let self = self else { return }
        self.isCapturingScreen = false
        guard !extractedText.isEmpty else {
          NSSound.beep()
          self.flashTemporaryNotice("No readable text found in image")
          return
        }
        self.deliverTextForBackgroundReading(extractedText, sourceLabel: sourceLabel)
      }
    }
  }

  private func deliverTextForBackgroundReading(_ extractedText: String, sourceLabel: String) {
    let alreadyOnReader = (webView.url?.path == "/reader")
    let formatter = DateFormatter()
    formatter.timeStyle = .short
    formatter.dateStyle = .none
    let captureTitle = "\(sourceLabel) · \(formatter.string(from: Date()))"
    let instantId = "cap_\(Int(Date().timeIntervalSince1970 * 1000))"

    readerGenerating = true
    readerTitle = captureTitle
    refreshStatusBarUI()

    // Fast path: if WKWebView is ALREADY on /reader, inject text straight into the page
    // with ZERO HTTP round-trip delay (syncs to /api/reader/capture asynchronously).
    if alreadyOnReader {
      deliverCaptureToBackgroundReader(
        id: instantId,
        title: captureTitle,
        text: extractedText
      )
      DispatchQueue.global(qos: .utility).async {
        _ = Self.postCaptureToServerSync(text: extractedText, title: captureTitle)
      }
      return
    }

    // Single direct POST to /api/reader/capture; only boot ensure-server.sh if unreachable
    DispatchQueue.global(qos: .userInteractive).async { [weak self] in
      var postResult = Self.postCaptureToServerSync(text: extractedText, title: captureTitle)
      if !postResult.ok {
        let ensureProc = Process()
        ensureProc.executableURL = URL(fileURLWithPath: "/bin/zsh")
        ensureProc.arguments = [kEnsureServerScript]
        try? ensureProc.run()
        ensureProc.waitUntilExit()
        postResult = Self.postCaptureToServerSync(text: extractedText, title: captureTitle)
      }

      DispatchQueue.main.async {
        guard let self = self else { return }
        self.deliverCaptureToBackgroundReader(
          id: postResult.id,
          title: captureTitle,
          text: extractedText
        )
      }
    }
  }

  private nonisolated static func postCaptureToServerSync(text: String, title: String) -> (ok: Bool, id: String) {
    let fallbackId = "cap_\(Int(Date().timeIntervalSince1970 * 1000))"
    guard let bodyData = try? JSONSerialization.data(
      withJSONObject: ["text": text, "title": title, "autoPlay": true],
      options: []
    ) else {
      return (false, fallbackId)
    }

    var req = URLRequest(url: kCaptureAPIURL)
    req.httpMethod = "POST"
    req.setValue("application/json", forHTTPHeaderField: "Content-Type")
    req.httpBody = bodyData
    req.timeoutInterval = 3.0

    let sem = DispatchSemaphore(value: 0)
    var ok = false
    var returnedId = fallbackId
    URLSession.shared.dataTask(with: req) { data, resp, _ in
      if let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode) {
        ok = true
      }
      if let data = data,
         let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
         let cap = json["capture"] as? [String: Any],
         let id = cap["id"] as? String {
        returnedId = id
      }
      sem.signal()
    }.resume()
    _ = sem.wait(timeout: .now() + 3.5)
    return (ok, returnedId)
  }

  private func deliverCaptureToBackgroundReader(id: String, title: String, text: String) {
    // Never activate or steal focus from the user's current app!
    let isAlreadyOnReader = (webView.url?.path == "/reader")

    if isAlreadyOnReader,
       let payloadData = try? JSONSerialization.data(
         withJSONObject: ["id": id, "title": title, "text": text, "autoPlay": true],
         options: []
       ),
       let payloadJSON = String(data: payloadData, encoding: .utf8) {
      let js = """
      (function() {
        if (typeof window.__llcReceiveScreenCapture === 'function') {
          window.__llcReceiveScreenCapture(\(payloadJSON));
          return true;
        }
        return false;
      })();
      """
      webView.evaluateJavaScript(js) { [weak self] result, _ in
        if let handled = result as? Bool, handled {
          return
        }
        // Fallback: load /reader?capture=<id> directly in the background
        if let url = URL(string: "http://127.0.0.1:\(kStudioPort)/reader?capture=\(id)") {
          self?.webView.load(URLRequest(url: url))
        }
      }
      return
    }

    // Load /reader?capture=<id> silently in the background WebView
    if let url = URL(string: "http://127.0.0.1:\(kStudioPort)/reader?capture=\(id)") {
      webView.load(URLRequest(url: url))
    }
  }

  @objc private func toggleReaderPauseFromMenuBar(_ sender: Any?) {
    webView.evaluateJavaScript("window.__llcReaderControl && window.__llcReaderControl('togglePause');", completionHandler: nil)
  }

  @objc private func stopReaderFromMenuBar(_ sender: Any?) {
    webView.evaluateJavaScript("window.__llcReaderControl && window.__llcReaderControl('stop');", completionHandler: nil)
    readerPlaying = false
    readerPaused = false
    readerGenerating = false
    refreshStatusBarUI()
  }

  @objc private func showReaderWindow(_ sender: Any?) {
    if webView.url?.path != "/reader" {
      webView.load(URLRequest(url: kReaderURL))
    }
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
  }

  @objc private func showStudioHomeWindow(_ sender: Any?) {
    if webView.url?.path != "/" {
      webView.load(URLRequest(url: kStudioURL))
    }
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
  }

  // MARK: - Window & WebView Setup

  private func setupMainWindow() {
    let contentConfig = WKWebViewConfiguration()
    contentConfig.mediaTypesRequiringUserActionForPlayback = []
    contentConfig.preferences.setValue(true, forKey: "allowFileAccessFromFileURLs")

    let userController = WKUserContentController()
    let bridgeScript = WKUserScript(
      source: kBlobDownloadBridgeJS,
      injectionTime: .atDocumentEnd,
      forMainFrameOnly: false
    )
    userController.addUserScript(bridgeScript)
    userController.add(self, name: "llcDownload")
    userController.add(self, name: "llcReaderState")
    contentConfig.userContentController = userController

    let initialFrame = NSRect(x: 0, y: 0, width: 1400, height: 880)
    webView = WKWebView(frame: initialFrame, configuration: contentConfig)
    webView.navigationDelegate = self
    webView.uiDelegate = self
    webView.allowsBackForwardNavigationGestures = true
    webView.setValue(false, forKey: "drawsBackground")

    window = NSWindow(
      contentRect: initialFrame,
      styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
      backing: .buffered,
      defer: false
    )
    window.title = kAppTitle
    window.titlebarAppearsTransparent = false
    window.backgroundColor = NSColor(calibratedRed: 0.957, green: 0.984, blue: 0.965, alpha: 1.0)
    window.minSize = NSSize(width: 360, height: 500)
    window.collectionBehavior = [.fullScreenPrimary]
    window.contentView = webView

    if !window.setFrameUsingName("LocalLearnersClubMainWindow") {
      window.center()
    }
    window.setFrameAutosaveName("LocalLearnersClubMainWindow")
    window.makeKeyAndOrderFront(nil)

    if let splashURL = Bundle.main.url(forResource: "splash", withExtension: "html"),
       let resourceURL = Bundle.main.resourceURL {
      webView.loadFileURL(splashURL, allowingReadAccessTo: resourceURL)
    } else {
      webView.loadHTMLString(kSplashHTML, baseURL: nil)
    }
  }

  private func loadFreshURL(_ url: URL) {
    let cacheTypes: Set<String> = [WKWebsiteDataTypeDiskCache, WKWebsiteDataTypeMemoryCache]
    WKWebsiteDataStore.default().removeData(ofTypes: cacheTypes, modifiedSince: .distantPast) { [weak self] in
      DispatchQueue.main.async {
        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 15)
        req.setValue("no-cache", forHTTPHeaderField: "Cache-Control")
        self?.webView.load(req)
      }
    }
  }

  private func bootServerAndLoadStudio() {
    // Fast-path check if http://127.0.0.1:3000 is already serving
    let probe = URLRequest(url: kStudioURL, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 1.2)
    URLSession.shared.dataTask(with: probe) { [weak self] _, response, _ in
      if let http = response as? HTTPURLResponse, (200..<500).contains(http.statusCode) {
        DispatchQueue.main.async {
          self?.loadFreshURL(kStudioURL)
        }
        // Still run ensure-server in background to warm QwenTTS
        DispatchQueue.global(qos: .utility).async {
          let warmProc = Process()
          warmProc.executableURL = URL(fileURLWithPath: "/bin/zsh")
          warmProc.arguments = [kEnsureServerScript]
          try? warmProc.run()
        }
        return
      }

      // Otherwise run ensure-server.sh on a background queue, then navigate
      DispatchQueue.global(qos: .userInitiated).async { [weak self] in
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: "/bin/zsh")
        proc.arguments = [kEnsureServerScript]
        try? proc.run()
        proc.waitUntilExit()

        DispatchQueue.main.async {
          guard let self = self else { return }
          if proc.terminationStatus == 0 {
            self.loadFreshURL(kStudioURL)
          } else {
            let errHTML = kSplashHTML.replacingOccurrences(
              of: "Setting up your study studio &amp; local AI buddy.",
              with: "Could not start local server on port 3000. Check \(kAppDir)/data/app-server.log and press ⌘R to retry."
            )
            self.webView.loadHTMLString(errHTML, baseURL: nil)
          }
        }
      }
    }.resume()
  }

  // MARK: - Menu Actions

  @objc private func reloadStudio(_ sender: Any?) {
    if webView.url == nil || webView.url?.scheme == "about" {
      bootServerAndLoadStudio()
    } else {
      webView.reloadFromOrigin()
    }
  }

  @objc private func openStudioHome(_ sender: Any?) {
    loadFreshURL(kStudioURL)
  }

  @objc private func openReaderSection(_ sender: Any?) {
    loadFreshURL(kReaderURL)
  }

  @objc private func goBackPage(_ sender: Any?) {
    if webView.canGoBack { webView.goBack() }
  }

  @objc private func goForwardPage(_ sender: Any?) {
    if webView.canGoForward { webView.goForward() }
  }

  @objc private func zoomInPage(_ sender: Any?) {
    currentZoom = min(2.0, currentZoom + 0.1)
    webView.pageZoom = currentZoom
  }

  @objc private func zoomOutPage(_ sender: Any?) {
    currentZoom = max(0.7, currentZoom - 0.1)
    webView.pageZoom = currentZoom
  }

  @objc private func zoomResetPage(_ sender: Any?) {
    currentZoom = 1.0
    webView.pageZoom = 1.0
  }

  @objc private func resizeToMobileCompact(_ sender: Any?) {
    guard let win = window else { return }
    var frame = win.frame
    let targetW: CGFloat = 392
    let targetH: CGFloat = min(844, (win.screen?.visibleFrame.height ?? 900) - 24)
    frame.origin.y += (frame.height - targetH)
    frame.size = NSSize(width: targetW, height: targetH)
    win.setFrame(frame, display: true, animate: true)
  }

  @objc private func resizeToDesktopStudio(_ sender: Any?) {
    guard let win = window else { return }
    let vis = win.screen?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
    let targetW: CGFloat = min(1400, vis.width - 40)
    let targetH: CGFloat = min(880, vis.height - 40)
    let frame = NSRect(
      x: vis.midX - targetW / 2,
      y: vis.midY - targetH / 2,
      width: targetW,
      height: targetH
    )
    win.setFrame(frame, display: true, animate: true)
  }

  // MARK: - WKScriptMessageHandler (Downloads + Live Reader Playback State)

  func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
    if message.name == "llcReaderState",
       let dict = message.body as? [String: Any] {
      readerPlaying = (dict["playing"] as? Bool) ?? false
      readerPaused = (dict["paused"] as? Bool) ?? false
      readerGenerating = (dict["generating"] as? Bool) ?? false
      if let t = dict["title"] as? String {
        readerTitle = t
      }
      refreshStatusBarUI()
      return
    }

    guard message.name == "llcDownload",
          let dict = message.body as? [String: Any],
          let filename = dict["filename"] as? String,
          let b64 = dict["base64"] as? String,
          let data = Data(base64Encoded: b64) else {
      return
    }

    let savePanel = NSSavePanel()
    savePanel.nameFieldStringValue = filename
    savePanel.canCreateDirectories = true
    savePanel.beginSheetModal(for: window) { response in
      if response == .OK, let targetURL = savePanel.url {
        try? data.write(to: targetURL)
      }
    }
  }

  // MARK: - WKNavigationDelegate

  func webView(
    _ webView: WKWebView,
    decidePolicyFor navigationAction: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    guard let url = navigationAction.request.url else {
      decisionHandler(.allow)
      return
    }

    // Keep all local app routes inside this native window
    if let host = url.host,
       (host == kStudioOriginHost1 || host == kStudioOriginHost2),
       (url.port == kStudioPort || url.port == nil) {
      decisionHandler(.allow)
      return
    }

    // Allow embedded iframes (e.g. YouTube embed inside SourceReader)
    if let targetFrame = navigationAction.targetFrame, !targetFrame.isMainFrame {
      decisionHandler(.allow)
      return
    }

    // Open external http/https links in the user's default system browser without leaving the app
    if let scheme = url.scheme?.lowercased(), (scheme == "http" || scheme == "https") {
      NSWorkspace.shared.open(url)
      decisionHandler(.cancel)
      return
    }

    decisionHandler(.allow)
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    if let title = webView.title, !title.isEmpty {
      window.title = title
    } else {
      window.title = kAppTitle
    }
  }

  // MARK: - WKUIDelegate (Native Open File Sheet, Confirm/Alert Sheets, Popup Handling)

  func webView(
    _ webView: WKWebView,
    createWebViewWith configuration: WKWebViewConfiguration,
    for navigationAction: WKNavigationAction,
    windowFeatures: WKWindowFeatures
  ) -> WKWebView? {
    if let url = navigationAction.request.url {
      if let host = url.host, (host == kStudioOriginHost1 || host == kStudioOriginHost2) {
        webView.load(URLRequest(url: url))
      } else {
        NSWorkspace.shared.open(url)
      }
    }
    return nil
  }

  func webView(
    _ webView: WKWebView,
    runOpenPanelWith parameters: WKOpenPanelParameters,
    initiatedByFrame frame: WKFrameInfo,
    completionHandler: @escaping ([URL]?) -> Void
  ) {
    let panel = NSOpenPanel()
    panel.allowsMultipleSelection = parameters.allowsMultipleSelection
    panel.canChooseDirectories = parameters.allowsDirectories
    panel.canChooseFiles = true
    panel.resolvesAliases = true
    panel.beginSheetModal(for: window) { result in
      if result == .OK {
        completionHandler(panel.urls)
      } else {
        completionHandler(nil)
      }
    }
  }

  func webView(
    _ webView: WKWebView,
    runJavaScriptAlertPanelWithMessage message: String,
    initiatedByFrame frame: WKFrameInfo,
    completionHandler: @escaping () -> Void
  ) {
    let alert = NSAlert()
    alert.messageText = kAppTitle
    alert.informativeText = message
    alert.addButton(withTitle: "OK")
    alert.beginSheetModal(for: window) { _ in
      completionHandler()
    }
  }

  func webView(
    _ webView: WKWebView,
    runJavaScriptConfirmPanelWithMessage message: String,
    initiatedByFrame frame: WKFrameInfo,
    completionHandler: @escaping (Bool) -> Void
  ) {
    let alert = NSAlert()
    alert.messageText = kAppTitle
    alert.informativeText = message
    alert.addButton(withTitle: "Confirm")
    alert.addButton(withTitle: "Cancel")
    alert.beginSheetModal(for: window) { response in
      completionHandler(response == .alertFirstButtonReturn)
    }
  }

  @available(macOS 12.0, *)
  func webView(
    _ webView: WKWebView,
    requestMediaCapturePermissionFor origin: WKSecurityOrigin,
    initiatedByFrame frame: WKFrameInfo,
    type: WKMediaCaptureType,
    decisionHandler: @escaping (WKPermissionDecision) -> Void
  ) {
    let host = origin.host.lowercased()
    if (host == kStudioOriginHost1 || host == kStudioOriginHost2) && type == .microphone {
      decisionHandler(.grant)
    } else {
      decisionHandler(.prompt)
    }
  }

  // MARK: - Standard macOS Menu Bar

  private func setupMainMenu() {
    let mainMenu = NSMenu()

    // 1. App Menu
    let appMenuItem = NSMenuItem()
    mainMenu.addItem(appMenuItem)
    let appMenu = NSMenu()
    appMenuItem.submenu = appMenu

    appMenu.addItem(withTitle: "About \(kAppTitle)", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
    appMenu.addItem(NSMenuItem.separator())
    appMenu.addItem(withTitle: "LLC Studio Home", action: #selector(openStudioHome(_:)), keyEquivalent: "H")
    appMenu.addItem(withTitle: "Follow-Along PDF Reader", action: #selector(openReaderSection(_:)), keyEquivalent: "R")
    let captureItem = appMenu.addItem(
      withTitle: "Capture & Read Screen Text",
      action: #selector(triggerScreenCaptureRead(_:)),
      keyEquivalent: "x"
    )
    captureItem.keyEquivalentModifierMask = [.option, .command]
    let speakSelItem = appMenu.addItem(
      withTitle: "Speak Highlighted Text",
      action: #selector(triggerSpeakHighlightedText(_:)),
      keyEquivalent: "s"
    )
    speakSelItem.keyEquivalentModifierMask = [.control, .command]
    appMenu.addItem(NSMenuItem.separator())
    appMenu.addItem(withTitle: "Hide \(kAppTitle)", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
    let hideOthers = appMenu.addItem(withTitle: "Hide Others", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h")
    hideOthers.keyEquivalentModifierMask = [.command, .option]
    appMenu.addItem(withTitle: "Show All", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
    appMenu.addItem(NSMenuItem.separator())
    appMenu.addItem(withTitle: "Quit \(kAppTitle)", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")

    // 2. Edit Menu (essential for ⌘C / ⌘V / ⌘X / ⌘A / ⌘Z inside WKWebView inputs)
    let editMenuItem = NSMenuItem()
    mainMenu.addItem(editMenuItem)
    let editMenu = NSMenu(title: "Edit")
    editMenuItem.submenu = editMenu

    editMenu.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z")
    let redoItem = editMenu.addItem(withTitle: "Redo", action: Selector(("redo:")), keyEquivalent: "Z")
    redoItem.keyEquivalentModifierMask = [.command, .shift]
    editMenu.addItem(NSMenuItem.separator())
    editMenu.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
    editMenu.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
    editMenu.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
    editMenu.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")

    // 3. View Menu
    let viewMenuItem = NSMenuItem()
    mainMenu.addItem(viewMenuItem)
    let viewMenu = NSMenu(title: "View")
    viewMenuItem.submenu = viewMenu

    viewMenu.addItem(withTitle: "Reload", action: #selector(reloadStudio(_:)), keyEquivalent: "r")
    viewMenu.addItem(withTitle: "Back", action: #selector(goBackPage(_:)), keyEquivalent: "[")
    viewMenu.addItem(withTitle: "Forward", action: #selector(goForwardPage(_:)), keyEquivalent: "]")
    viewMenu.addItem(NSMenuItem.separator())
    viewMenu.addItem(withTitle: "Actual Size", action: #selector(zoomResetPage(_:)), keyEquivalent: "0")
    viewMenu.addItem(withTitle: "Zoom In", action: #selector(zoomInPage(_:)), keyEquivalent: "=")
    viewMenu.addItem(withTitle: "Zoom Out", action: #selector(zoomOutPage(_:)), keyEquivalent: "-")
    viewMenu.addItem(NSMenuItem.separator())
    let fullScreen = viewMenu.addItem(withTitle: "Toggle Full Screen", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
    fullScreen.keyEquivalentModifierMask = [.command, .control]

    // 4. Window Menu
    let windowMenuItem = NSMenuItem()
    mainMenu.addItem(windowMenuItem)
    let windowMenu = NSMenu(title: "Window")
    windowMenuItem.submenu = windowMenu

    windowMenu.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
    windowMenu.addItem(withTitle: "Close Window", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
    windowMenu.addItem(NSMenuItem.separator())
    let mobileWinItem = windowMenu.addItem(
      withTitle: "Compact Mobile Size",
      action: #selector(resizeToMobileCompact(_:)),
      keyEquivalent: "m"
    )
    mobileWinItem.keyEquivalentModifierMask = [.command, .option]
    let desktopWinItem = windowMenu.addItem(
      withTitle: "Desktop Studio Size",
      action: #selector(resizeToDesktopStudio(_:)),
      keyEquivalent: "d"
    )
    desktopWinItem.keyEquivalentModifierMask = [.command, .option]
    windowMenu.addItem(NSMenuItem.separator())
    windowMenu.addItem(withTitle: "Bring All to Front", action: #selector(NSApplication.arrangeInFront(_:)), keyEquivalent: "")

    NSApp.mainMenu = mainMenu
    NSApp.windowsMenu = windowMenu
  }
}

@main
struct LocalLearnersClubMain {
  @MainActor
  static func main() {
    let app = NSApplication.shared
    app.setActivationPolicy(.regular)
    let delegate = AppDelegate()
    app.delegate = delegate
    app.run()
  }
}
