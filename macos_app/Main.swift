import Cocoa
import WebKit

final class AppDelegate: NSObject, NSApplicationDelegate, WKUIDelegate, WKNavigationDelegate, WKScriptMessageHandler, WKDownloadDelegate {
    private var window: NSWindow!
    private var webView: WKWebView!
    private var loadingLabel: NSTextField!
    private var serverProcess: Process?
    private var startedServerByApp = false
    private var lastMouseDownEvent: NSEvent?
    private var lastMouseDownAt: TimeInterval = 0
    private var mouseDownMonitor: Any?
    private var mouseUpMonitor: Any?

    private let port = 8788
    private var healthURL: URL { URL(string: "http://127.0.0.1:\(port)/api/health")! }
    private var appURL: URL { URL(string: "http://127.0.0.1:\(port)/?desktop=1")! }
    private var pidFileURL: URL {
        FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Logs/Sonora.pid")
    }
    private var logFileURL: URL {
        FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Logs/Sonora.log")
    }

    private lazy var directSession: URLSession = {
        let cfg = URLSessionConfiguration.ephemeral
        cfg.connectionProxyDictionary = [:]
        cfg.timeoutIntervalForRequest = 1.5
        return URLSession(configuration: cfg)
    }()

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)
        setupMainMenu()
        setupWindow()
        NSApp.activate(ignoringOtherApps: true)
        ensureBackendAndLoad()
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        return true
    }

    func applicationWillTerminate(_ notification: Notification) {
        if let monitor = mouseDownMonitor {
            NSEvent.removeMonitor(monitor)
            mouseDownMonitor = nil
        }
        if let monitor = mouseUpMonitor {
            NSEvent.removeMonitor(monitor)
            mouseUpMonitor = nil
        }
        lastMouseDownEvent = nil
        if startedServerByApp, let proc = serverProcess, proc.isRunning {
            proc.terminate()
            let deadline = Date().addingTimeInterval(2.5)
            while proc.isRunning && Date() < deadline {
                Thread.sleep(forTimeInterval: 0.05)
            }
            try? FileManager.default.removeItem(at: pidFileURL)
        }
    }

    private func setupMainMenu() {
        let mainMenu = NSMenu()

        // App Menu
        let appItem = NSMenuItem()
        mainMenu.addItem(appItem)
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "About Sonora", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(NSMenuItem.separator())
        appMenu.addItem(withTitle: "Hide Sonora", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        appMenu.addItem(NSMenuItem.separator())
        appMenu.addItem(withTitle: "Quit Sonora", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appItem.submenu = appMenu

        // Edit Menu (enables Cmd+C/V/X/A/Z in WKWebView)
        let editItem = NSMenuItem()
        mainMenu.addItem(editItem)
        let editMenu = NSMenu(title: "Edit")
        editMenu.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z")
        editMenu.addItem(withTitle: "Redo", action: Selector(("redo:")), keyEquivalent: "Z")
        editMenu.addItem(NSMenuItem.separator())
        editMenu.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editItem.submenu = editMenu

        // View Menu
        let viewItem = NSMenuItem()
        mainMenu.addItem(viewItem)
        let viewMenu = NSMenu(title: "View")
        viewMenu.addItem(withTitle: "Reload", action: #selector(reloadPage), keyEquivalent: "r")
        viewMenu.addItem(withTitle: "Toggle Full Screen", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
        viewItem.submenu = viewMenu

        NSApp.mainMenu = mainMenu
    }

    @objc private func reloadPage() {
        webView?.reloadFromOrigin()
    }

    private func setupWindow() {
        let frame = NSRect(x: 0, y: 0, width: 1380, height: 880)
        window = NSWindow(
            contentRect: frame,
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        window.minSize = NSSize(width: 1020, height: 680)
        window.center()
        window.title = "Sonora"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.appearance = NSAppearance(named: .darkAqua)
        window.backgroundColor = NSColor(red: 11.0 / 255.0, green: 13.0 / 255.0, blue: 17.0 / 255.0, alpha: 1.0)
        window.isMovableByWindowBackground = true

        let config = WKWebViewConfiguration()
        config.mediaTypesRequiringUserActionForPlayback = []
        config.userContentController.add(self, name: "saveFile")
        config.userContentController.add(self, name: "windowAction")

        webView = WKWebView(frame: frame, configuration: config)
        webView.autoresizingMask = [.width, .height]
        webView.uiDelegate = self
        webView.navigationDelegate = self
        webView.setValue(false, forKey: "drawsBackground")
        webView.isHidden = true

        let rootView = NSView(frame: frame)
        rootView.wantsLayer = true
        rootView.layer?.backgroundColor = window.backgroundColor.cgColor

        loadingLabel = NSTextField(labelWithString: "正在启动 Sonora 声澜引擎…")
        loadingLabel.textColor = NSColor(white: 0.72, alpha: 1.0)
        loadingLabel.font = NSFont.systemFont(ofSize: 13, weight: .medium)
        loadingLabel.translatesAutoresizingMaskIntoConstraints = false

        rootView.addSubview(webView)
        rootView.addSubview(loadingLabel)
        NSLayoutConstraint.activate([
            loadingLabel.centerXAnchor.constraint(equalTo: rootView.centerXAnchor),
            loadingLabel.centerYAnchor.constraint(equalTo: rootView.centerYAnchor),
        ])

        mouseDownMonitor = NSEvent.addLocalMonitorForEvents(matching: .leftMouseDown) { [weak self] event in
            guard let self = self else { return event }
            if event.window === self.window {
                self.lastMouseDownEvent = event
                self.lastMouseDownAt = ProcessInfo.processInfo.systemUptime
            }
            return event
        }
        mouseUpMonitor = NSEvent.addLocalMonitorForEvents(matching: .leftMouseUp) { [weak self] event in
            self?.lastMouseDownEvent = nil
            self?.lastMouseDownAt = 0
            return event
        }

        window.contentView = rootView
        window.makeKeyAndOrderFront(nil)
    }

    private func ensureBackendAndLoad() {
        checkHealth { [weak self] healthy in
            guard let self = self else { return }
            if healthy {
                DispatchQueue.main.async {
                    self.webView.load(URLRequest(url: self.appURL, cachePolicy: .reloadIgnoringLocalCacheData))
                }
                return
            }
            self.startBackendProcess()
            self.pollHealth(attemptsLeft: 80)
        }
    }

    private func checkHealth(completion: @escaping (Bool) -> Void) {
        let task = directSession.dataTask(with: healthURL) { _, response, error in
            if let http = response as? HTTPURLResponse, http.statusCode == 200, error == nil {
                completion(true)
            } else {
                completion(false)
            }
        }
        task.resume()
    }

    private func shellSingleQuote(_ value: String) -> String {
        return "'" + value.replacingOccurrences(of: "'", with: "'\\''") + "'"
    }

    private func startBackendProcess() {
        guard let projectDir = (
            Bundle.main.object(forInfoDictionaryKey: "SonoraProjectDir") as? String
            ?? Bundle.main.object(forInfoDictionaryKey: "GVSProjectDir") as? String
        ), !projectDir.isEmpty else {
            return
        }
        try? FileManager.default.createDirectory(at: logFileURL.deletingLastPathComponent(), withIntermediateDirectories: true)

        let qDir = shellSingleQuote(projectDir)
        let qLog = shellSingleQuote(logFileURL.path)
        let cmd = """
        export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:$PATH"
        [ -f "$HOME/.zprofile" ] && source "$HOME/.zprofile" >/dev/null 2>&1 || true
        [ -f "$HOME/.zshrc" ] && source "$HOME/.zshrc" >/dev/null 2>&1 || true
        PROJ_DIR=\(qDir)
        LOG_FILE=\(qLog)
        cd "$PROJ_DIR" || exit 1
        if [ -x "$PROJ_DIR/.venv/bin/python" ]; then
          PY="$PROJ_DIR/.venv/bin/python"
        else
          PY="$(command -v python3)"
        fi
        exec "$PY" "$PROJ_DIR/server.py" >> "$LOG_FILE" 2>&1
        """

        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: "/bin/zsh")
        proc.arguments = ["-c", cmd]
        do {
            try proc.run()
            serverProcess = proc
            startedServerByApp = true
            try? "\(proc.processIdentifier)\n".write(to: pidFileURL, atomically: true, encoding: .utf8)
        } catch {
            DispatchQueue.main.async {
                self.showFatalAlert("无法启动后端服务: \(error.localizedDescription)")
            }
        }
    }

    private func pollHealth(attemptsLeft: Int) {
        if attemptsLeft <= 0 {
            DispatchQueue.main.async {
                self.showFatalAlert("后端服务启动超时，请检查日志：\n~/Library/Logs/Sonora.log")
            }
            return
        }
        DispatchQueue.global().asyncAfter(deadline: .now() + 0.25) { [weak self] in
            guard let self = self else { return }
            self.checkHealth { healthy in
                if healthy {
                    DispatchQueue.main.async {
                        self.webView.load(URLRequest(url: self.appURL, cachePolicy: .reloadIgnoringLocalCacheData))
                    }
                } else {
                    self.pollHealth(attemptsLeft: attemptsLeft - 1)
                }
            }
        }
    }

    private func showFatalAlert(_ message: String) {
        let alert = NSAlert()
        alert.messageText = "Sonora 启动失败"
        alert.informativeText = message
        alert.alertStyle = .critical
        alert.runModal()
    }

    // MARK: - WKScriptMessageHandler (Window Actions & Base64 Blob Save)
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        if message.name == "windowAction" {
            guard let body = message.body as? [String: Any],
                  let action = body["action"] as? String else {
                return
            }
            if action == "startDrag" {
                DispatchQueue.main.async { [weak self] in
                    guard let self = self, let win = self.window else { return }
                    guard (NSEvent.pressedMouseButtons & 1) != 0 else { return }
                    let age = ProcessInfo.processInfo.systemUptime - self.lastMouseDownAt
                    guard let dragEvent = self.lastMouseDownEvent, age >= 0, age <= 0.6 else { return }
                    win.performDrag(with: dragEvent)
                }
            } else if action == "toggleZoom" {
                DispatchQueue.main.async { [weak self] in
                    self?.window?.performZoom(nil)
                }
            }
            return
        }

        guard message.name == "saveFile",
              let body = message.body as? [String: Any],
              let filename = body["filename"] as? String,
              let b64 = body["base64"] as? String,
              let data = Data(base64Encoded: b64) else {
            return
        }
        let panel = NSSavePanel()
        panel.nameFieldStringValue = filename
        panel.beginSheetModal(for: window) { [weak self] resp in
            if resp == .OK, let url = panel.url {
                do {
                    try data.write(to: url, options: .atomic)
                } catch {
                    let alert = NSAlert()
                    alert.messageText = "文件保存失败"
                    alert.informativeText = error.localizedDescription
                    alert.alertStyle = .warning
                    if let win = self?.window {
                        alert.beginSheetModal(for: win, completionHandler: nil)
                    } else {
                        alert.runModal()
                    }
                }
            }
        }
    }

    // MARK: - WKUIDelegate (File Open, JS Alerts/Confirms, Mic Permission, External Links)
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = navigationAction.request.url,
           let scheme = url.scheme?.lowercased(),
           (scheme == "http" || scheme == "https") {
            NSWorkspace.shared.open(url)
        }
        return nil
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = false
        panel.canChooseFiles = true
        panel.beginSheetModal(for: window) { resp in
            completionHandler(resp == .OK ? panel.urls : nil)
        }
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let alert = NSAlert()
        alert.messageText = "Sonora"
        alert.informativeText = message
        alert.beginSheetModal(for: window) { _ in completionHandler() }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = NSAlert()
        alert.messageText = "Sonora"
        alert.informativeText = message
        alert.addButton(withTitle: "确定")
        alert.addButton(withTitle: "取消")
        alert.beginSheetModal(for: window) { resp in
            completionHandler(resp == .alertFirstButtonReturn)
        }
    }

    @available(macOS 12.0, *)
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        if origin.host == "127.0.0.1" || origin.host == "localhost" {
            decisionHandler(.grant)
        } else {
            decisionHandler(.deny)
        }
    }

    // MARK: - WKNavigationDelegate & WKDownloadDelegate
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if let url = navigationAction.request.url,
           let scheme = url.scheme?.lowercased(),
           (scheme == "http" || scheme == "https"),
           let host = url.host?.lowercased(),
           host != "127.0.0.1" && host != "localhost" {
            NSWorkspace.shared.open(url)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        loadingLabel.isHidden = true
        webView.isHidden = false
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        loadingLabel.isHidden = true
        webView.isHidden = false
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        loadingLabel.isHidden = true
        webView.isHidden = false
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = suggestedFilename
        panel.beginSheetModal(for: window) { resp in
            completionHandler(resp == .OK ? panel.url : nil)
        }
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.run()
