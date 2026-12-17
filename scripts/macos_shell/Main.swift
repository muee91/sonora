import Cocoa
import QuartzCore
import WebKit

private final class SonoraSplashView: NSView {
    private let isLight: Bool
    private let emblemHost = NSView()
    private let titleLabel = NSTextField(labelWithString: "SONORA")
    private let subtitleLabel = NSTextField(labelWithString: "声澜音频工作台")
    private var didStartAnimation = false

    init(frame: NSRect, isLight: Bool) {
        self.isLight = isLight
        super.init(frame: frame)
        wantsLayer = true
        layer?.backgroundColor = (
            isLight
                ? NSColor(red: 242.0 / 255.0, green: 243.0 / 255.0, blue: 246.0 / 255.0, alpha: 1.0)
                : NSColor(red: 8.0 / 255.0, green: 9.0 / 255.0, blue: 13.0 / 255.0, alpha: 1.0)
        ).cgColor
        setupSubviews()
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    private func setupSubviews() {
        let glow = CAGradientLayer()
        glow.type = .radial
        glow.colors = [
            NSColor(red: 245.0 / 255.0, green: 158.0 / 255.0, blue: 11.0 / 255.0, alpha: isLight ? 0.11 : 0.13).cgColor,
            NSColor(red: 245.0 / 255.0, green: 158.0 / 255.0, blue: 11.0 / 255.0, alpha: 0.0).cgColor,
        ]
        glow.startPoint = CGPoint(x: 0.5, y: 0.5)
        glow.endPoint = CGPoint(x: 1.0, y: 1.0)
        glow.frame = CGRect(x: bounds.midX - 210, y: bounds.midY - 130, width: 420, height: 280)
        glow.name = "sonoraGlow"
        layer?.addSublayer(glow)

        let stack = NSStackView()
        stack.orientation = .vertical
        stack.alignment = .centerX
        stack.spacing = 10
        stack.translatesAutoresizingMaskIntoConstraints = false

        emblemHost.wantsLayer = true
        emblemHost.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            emblemHost.widthAnchor.constraint(equalToConstant: 64),
            emblemHost.heightAnchor.constraint(equalToConstant: 64),
        ])

        let attrTitle = NSAttributedString(
            string: "SONORA",
            attributes: [
                .font: NSFont.systemFont(ofSize: 16, weight: .semibold),
                .foregroundColor: isLight
                    ? NSColor(red: 17.0 / 255.0, green: 24.0 / 255.0, blue: 39.0 / 255.0, alpha: 1.0)
                    : NSColor(red: 244.0 / 255.0, green: 245.0 / 255.0, blue: 248.0 / 255.0, alpha: 1.0),
                .kern: 2.8,
            ]
        )
        titleLabel.attributedStringValue = attrTitle
        titleLabel.alignment = .center
        titleLabel.alphaValue = 0.0

        subtitleLabel.stringValue = "声澜音频工作台"
        subtitleLabel.font = NSFont.systemFont(ofSize: 11.5, weight: .regular)
        subtitleLabel.textColor = isLight
            ? NSColor(red: 71.0 / 255.0, green: 85.0 / 255.0, blue: 105.0 / 255.0, alpha: 1.0)
            : NSColor(red: 156.0 / 255.0, green: 163.0 / 255.0, blue: 178.0 / 255.0, alpha: 0.9)
        subtitleLabel.alignment = .center
        subtitleLabel.alphaValue = 0.0

        stack.addArrangedSubview(emblemHost)
        stack.setCustomSpacing(16, after: emblemHost)
        stack.addArrangedSubview(titleLabel)
        stack.setCustomSpacing(4, after: titleLabel)
        stack.addArrangedSubview(subtitleLabel)

        addSubview(stack)
        NSLayoutConstraint.activate([
            stack.centerXAnchor.constraint(equalTo: centerXAnchor),
            stack.centerYAnchor.constraint(equalTo: centerYAnchor),
        ])
    }

    override func layout() {
        super.layout()
        if let glow = layer?.sublayers?.first(where: { $0.name == "sonoraGlow" }) {
            CATransaction.begin()
            CATransaction.setDisableActions(true)
            glow.frame = CGRect(x: bounds.midX - 210, y: bounds.midY - 125, width: 420, height: 280)
            CATransaction.commit()
        }
    }

    private func makePath(from p0: CGPoint, c1: CGPoint, c2: CGPoint, p1: CGPoint) -> CGPath {
        // Flip SVG 64x64 Y-down coords into AppKit Y-up coords
        let path = CGMutablePath()
        path.move(to: CGPoint(x: p0.x, y: 64 - p0.y))
        path.addCurve(
            to: CGPoint(x: p1.x, y: 64 - p1.y),
            control1: CGPoint(x: c1.x, y: 64 - c1.y),
            control2: CGPoint(x: c2.x, y: 64 - c2.y)
        )
        return path
    }

    private func addAnimatedRibbon(
        path: CGPath,
        lineWidth: CGFloat,
        colors: [CGColor],
        delay: CFTimeInterval,
        duration: CFTimeInterval
    ) {
        guard let hostLayer = emblemHost.layer else { return }
        let mask = CAShapeLayer()
        mask.path = path
        mask.fillColor = nil
        mask.strokeColor = NSColor.white.cgColor
        mask.lineWidth = lineWidth
        mask.lineCap = .round
        mask.strokeStart = 0
        mask.strokeEnd = 0

        let grad = CAGradientLayer()
        grad.frame = CGRect(x: 0, y: 0, width: 64, height: 64)
        grad.colors = colors
        grad.startPoint = CGPoint(x: 0.18, y: 0.25)
        grad.endPoint = CGPoint(x: 0.85, y: 0.78)
        grad.mask = mask
        hostLayer.addSublayer(grad)

        let anim = CABasicAnimation(keyPath: "strokeEnd")
        anim.fromValue = 0
        anim.toValue = 1
        anim.duration = duration
        anim.beginTime = CACurrentMediaTime() + delay
        anim.timingFunction = CAMediaTimingFunction(controlPoints: 0.16, 1.0, 0.3, 1.0)
        anim.fillMode = .forwards
        anim.isRemovedOnCompletion = false
        mask.add(anim, forKey: "draw")
    }

    func startLaunchAnimation() {
        guard !didStartAnimation, let hostLayer = emblemHost.layer else { return }
        didStartAnimation = true

        let amber = NSColor(red: 245.0 / 255.0, green: 158.0 / 255.0, blue: 11.0 / 255.0, alpha: 1.0).cgColor
        let orange = NSColor(red: 249.0 / 255.0, green: 115.0 / 255.0, blue: 22.0 / 255.0, alpha: 1.0).cgColor
        let coral = NSColor(red: 251.0 / 255.0, green: 113.0 / 255.0, blue: 68.0 / 255.0, alpha: 1.0).cgColor
        let ink = (
            isLight
                ? NSColor(red: 17.0 / 255.0, green: 24.0 / 255.0, blue: 39.0 / 255.0, alpha: 0.92)
                : NSColor(red: 248.0 / 255.0, green: 250.0 / 255.0, blue: 252.0 / 255.0, alpha: 0.95)
        ).cgColor

        addAnimatedRibbon(
            path: makePath(from: CGPoint(x: 14.0, y: 33.5), c1: CGPoint(x: 25.5, y: 33.5), c2: CGPoint(x: 27.5, y: 18.2), p1: CGPoint(x: 42.5, y: 18.2)),
            lineWidth: 4.4,
            colors: [amber, orange],
            delay: 0.02,
            duration: 0.46
        )
        addAnimatedRibbon(
            path: makePath(from: CGPoint(x: 14.0, y: 39.5), c1: CGPoint(x: 28.0, y: 39.5), c2: CGPoint(x: 30.8, y: 24.2), p1: CGPoint(x: 49.5, y: 24.2)),
            lineWidth: 4.4,
            colors: [amber, orange, coral],
            delay: 0.09,
            duration: 0.48
        )
        addAnimatedRibbon(
            path: makePath(from: CGPoint(x: 21.0, y: 45.5), c1: CGPoint(x: 34.0, y: 45.5), c2: CGPoint(x: 36.5, y: 30.2), p1: CGPoint(x: 49.5, y: 30.2)),
            lineWidth: 4.4,
            colors: [orange, coral],
            delay: 0.16,
            duration: 0.48
        )
        addAnimatedRibbon(
            path: makePath(from: CGPoint(x: 20.8, y: 39.2), c1: CGPoint(x: 25.6, y: 38.2), c2: CGPoint(x: 28.6, y: 33.2), p1: CGPoint(x: 31.8, y: 29.0)),
            lineWidth: 2.2,
            colors: [ink, ink],
            delay: 0.18,
            duration: 0.36
        )

        let dot = CAShapeLayer()
        dot.path = CGPath(ellipseIn: CGRect(x: 34.8 - 1.6, y: (64 - 26.4) - 1.6, width: 3.2, height: 3.2), transform: nil)
        dot.fillColor = ink
        dot.opacity = 0
        hostLayer.addSublayer(dot)

        let dotAnim = CABasicAnimation(keyPath: "opacity")
        dotAnim.fromValue = 0
        dotAnim.toValue = 1
        dotAnim.duration = 0.24
        dotAnim.beginTime = CACurrentMediaTime() + 0.30
        dotAnim.fillMode = .forwards
        dotAnim.isRemovedOnCompletion = false
        dot.add(dotAnim, forKey: "fadeIn")

        DispatchQueue.main.asyncAfter(deadline: .now() + 0.14) { [weak self] in
            NSAnimationContext.runAnimationGroup { ctx in
                ctx.duration = 0.42
                ctx.timingFunction = CAMediaTimingFunction(controlPoints: 0.16, 1.0, 0.3, 1.0)
                self?.titleLabel.animator().alphaValue = 1.0
                self?.subtitleLabel.animator().alphaValue = 1.0
            }
        }
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKUIDelegate, WKNavigationDelegate, WKScriptMessageHandler, WKDownloadDelegate {
    private var window: NSWindow!
    private var webView: WKWebView!
    private var splashView: SonoraSplashView?
    private var splashShownAt: TimeInterval = 0
    private var hasRevealedWebView = false
    private var revealScheduled = false
    private var serverProcess: Process?
    private var startedServerByApp = false
    private var audioSilencedForExit = false
    private var isSilencingForExit = false
    private var exitSilenceWaiters: [() -> Void] = []
    private var allowWindowClose = false
    private var lastMouseDownEvent: NSEvent?
    private var lastMouseDownAt: TimeInterval = 0
    private var mouseDownMonitor: Any?
    private var mouseUpMonitor: Any?

    private var port = 8788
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

    private func silenceAudioThen(_ action: @escaping () -> Void) {
        guard let wv = webView else {
            action()
            return
        }
        var didRun = false
        let finish = {
            if didRun { return }
            didRun = true
            if #available(macOS 12.0, *) {
                wv.pauseAllMediaPlayback {
                    action()
                }
            } else {
                action()
            }
        }
        let js = """
        (function(){
          try {
            if (typeof window.__sonoraSilenceAudioForQuit === 'function') {
              window.__sonoraSilenceAudioForQuit();
              return true;
            }
            document.querySelectorAll('audio, video').forEach(function(el){
              try { el.volume = 0; el.pause(); } catch(e){}
            });
          } catch(e){}
          return false;
        })();
        """
        wv.evaluateJavaScript(js) { _, _ in
            // Allow Web Audio gain ramp (~30ms) + CoreAudio output buffer to drain cleanly to silence.
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.14) {
                finish()
            }
        }
        // Hard safety cap so closing/quitting never hangs if WebContent is unresponsive.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) {
            finish()
        }
    }

    private func isLoopbackHost(_ rawHost: String?) -> Bool {
        guard let h = rawHost?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() else {
            return false
        }
        return h == "127.0.0.1" || h == "localhost" || h == "::1" || h == "[::1]"
    }

    private func isAllowedAppURL(_ url: URL?) -> Bool {
        guard let url = url,
              let scheme = url.scheme?.lowercased(),
              scheme == "http",
              isLoopbackHost(url.host) else {
            return false
        }
        return (url.port ?? 80) == self.port
    }

    @available(macOS 12.0, *)
    private func isAllowedAppOrigin(_ origin: WKSecurityOrigin) -> Bool {
        let proto = origin.protocol.lowercased()
        guard proto == "http", isLoopbackHost(origin.host) else {
            return false
        }
        let effPort = origin.port == 0 ? 80 : origin.port
        return effPort == self.port
    }

    private func enqueueExitSilence(_ waiter: @escaping () -> Void) {
        exitSilenceWaiters.append(waiter)
        if isSilencingForExit {
            return
        }
        isSilencingForExit = true
        silenceAudioThen { [weak self] in
            guard let self = self else {
                waiter()
                return
            }
            self.audioSilencedForExit = true
            self.isSilencingForExit = false
            let pending = self.exitSilenceWaiters
            self.exitSilenceWaiters.removeAll()
            for fn in pending {
                fn()
            }
        }
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        if allowWindowClose || audioSilencedForExit {
            return true
        }
        enqueueExitSilence { [weak self] in
            guard let self = self else { return }
            self.allowWindowClose = true
            sender.close()
        }
        return false
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        if audioSilencedForExit {
            return .terminateNow
        }
        enqueueExitSilence {
            sender.reply(toApplicationShouldTerminate: true)
        }
        return .terminateLater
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
        if startedServerByApp, let proc = serverProcess {
            let pid = proc.processIdentifier
            if pid > 0 {
                let pgid = -pid
                var exited = (kill(pgid, 0) != 0 && !proc.isRunning)
                if !exited {
                    _ = kill(pgid, SIGTERM)
                    let deadline = Date().addingTimeInterval(2.5)
                    while Date() < deadline {
                        if !proc.isRunning && kill(pgid, 0) != 0 {
                            exited = true
                            break
                        }
                        Thread.sleep(forTimeInterval: 0.05)
                    }
                    if !exited {
                        _ = kill(pgid, SIGKILL)
                        let killDeadline = Date().addingTimeInterval(0.4)
                        while Date() < killDeadline {
                            if !proc.isRunning && kill(pgid, 0) != 0 {
                                exited = true
                                break
                            }
                            Thread.sleep(forTimeInterval: 0.04)
                        }
                    }
                }
                if exited {
                    try? FileManager.default.removeItem(at: pidFileURL)
                }
            }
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
        silenceAudioThen { [weak self] in
            self?.webView?.reloadFromOrigin()
        }
    }

    private func prefersLightTheme() -> Bool {
        let stateURL = FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Application Support/Sonora/studio_state.json")
        if let data = try? Data(contentsOf: stateURL),
           let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let theme = obj["theme"] as? String {
            if theme == "light" { return true }
            if theme == "dark" { return false }
        }
        let best = NSApp.effectiveAppearance.bestMatch(from: [.aqua, .darkAqua])
        return best == .aqua
    }

    private func setupWindow() {
        let isLight = prefersLightTheme()
        let frame = NSRect(x: 0, y: 0, width: 1380, height: 880)
        window = NSWindow(
            contentRect: frame,
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        window.minSize = NSSize(width: 1340, height: 800)
        window.contentMinSize = NSSize(width: 1340, height: 780)
        window.center()
        window.title = "Sonora"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.appearance = NSAppearance(named: isLight ? .aqua : .darkAqua)
        window.backgroundColor = isLight
            ? NSColor(red: 242.0 / 255.0, green: 243.0 / 255.0, blue: 246.0 / 255.0, alpha: 1.0)
            : NSColor(red: 8.0 / 255.0, green: 9.0 / 255.0, blue: 13.0 / 255.0, alpha: 1.0)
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
        webView.alphaValue = 0.0
        webView.isHidden = true

        let rootView = NSView(frame: frame)
        rootView.wantsLayer = true
        rootView.layer?.backgroundColor = window.backgroundColor.cgColor

        let splash = SonoraSplashView(frame: frame, isLight: isLight)
        splash.autoresizingMask = [.width, .height]
        splashView = splash

        rootView.addSubview(webView)
        rootView.addSubview(splash)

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

        window.delegate = self
        window.contentView = rootView
        window.makeKeyAndOrderFront(nil)
        splashShownAt = ProcessInfo.processInfo.systemUptime
        splash.startLaunchAnimation()
    }

    private func loadStudioURL() {
        webView.load(URLRequest(url: appURL, cachePolicy: .useProtocolCachePolicy))
        // Safety fallback so splash never hangs indefinitely on slow subresources
        DispatchQueue.main.asyncAfter(deadline: .now() + 2.0) { [weak self] in
            self?.revealWebViewSmoothly()
        }
    }

    private struct BackendIdentity {
        let pid: Int32
        let launcherPid: Int32
    }

    private func fetchJSON(url: URL, completion: @escaping ([String: Any]?) -> Void) {
        directSession.dataTask(with: url) { data, response, error in
            guard error == nil,
                  let http = response as? HTTPURLResponse,
                  http.statusCode == 200,
                  let data = data,
                  let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                completion(nil)
                return
            }
            completion(obj)
        }.resume()
    }

    private func probeBackend(completion: @escaping (BackendIdentity?) -> Void) {
        let probedPort = port
        fetchJSON(url: healthURL) { obj in
            guard let obj = obj,
                  (obj["ok"] as? Bool) == true,
                  obj["breeze_ready"] != nil || obj["github_repo"] != nil || obj["sfx_ready"] != nil else {
                completion(nil)
                return
            }
            let jsonPid = (obj["pid"] as? NSNumber)?.int32Value ?? 0
            let launcherPid = (obj["launcher_pid"] as? NSNumber)?.int32Value ?? 0
            let resolvedPid = jsonPid > 0 ? jsonPid : (self.listeningPid(on: probedPort) ?? 0)
            completion(BackendIdentity(pid: resolvedPid, launcherPid: launcherPid))
        }
    }

    private func listeningPid(on port: Int) -> Int32? {
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: "/usr/sbin/lsof")
        proc.arguments = ["-nP", "-iTCP:\(port)", "-sTCP:LISTEN", "-t"]
        let pipe = Pipe()
        proc.standardOutput = pipe
        proc.standardError = FileHandle.nullDevice
        do {
            try proc.run()
        } catch {
            return nil
        }
        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        proc.waitUntilExit()
        guard let text = String(data: data, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines),
              let first = text.split(separator: "\n").first,
              let pid = Int32(String(first).trimmingCharacters(in: .whitespaces)) else {
            return nil
        }
        return pid > 0 ? pid : nil
    }

    private func fetchAddonTaskActive(completion: @escaping (Bool?) -> Void) {
        guard let url = URL(string: "http://127.0.0.1:\(port)/api/local/addons/task-status") else {
            completion(nil)
            return
        }
        fetchJSON(url: url) { obj in
            if let obj = obj, let active = obj["active"] as? Bool {
                completion(active)
            } else {
                completion(nil)
            }
        }
    }

    private func isOtherSonoraAppAlive(launcherPid: Int32) -> Bool {
        guard launcherPid > 0, launcherPid != Int32(getpid()) else { return false }
        guard let app = NSRunningApplication(processIdentifier: pid_t(launcherPid)), !app.isTerminated else {
            return false
        }
        if let mine = Bundle.main.bundleIdentifier, let other = app.bundleIdentifier {
            return mine == other
        }
        return true
    }

    private func terminateBackendPid(_ pid: Int32) {
        guard pid > 0, pid != Int32(getpid()) else { return }
        _ = Darwin.kill(pid, SIGTERM)
    }

    private func canBindLocalPort(_ port: Int) -> Bool {
        let fd = socket(AF_INET, SOCK_STREAM, 0)
        guard fd >= 0 else { return false }
        defer { Darwin.close(fd) }
        var yes: Int32 = 1
        _ = setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &yes, socklen_t(MemoryLayout<Int32>.size))
        var addr = sockaddr_in()
        addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        addr.sin_family = sa_family_t(AF_INET)
        addr.sin_port = in_port_t(UInt16(port).bigEndian)
        addr.sin_addr = in_addr(s_addr: inet_addr("127.0.0.1"))
        let rc = withUnsafePointer(to: &addr) { ptr in
            ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sa in
                Darwin.bind(fd, sa, socklen_t(MemoryLayout<sockaddr_in>.size))
            }
        }
        return rc == 0
    }

    private func allocateFreeLocalPort() -> Int {
        let fd = socket(AF_INET, SOCK_STREAM, 0)
        guard fd >= 0 else { return port + 1 }
        defer { Darwin.close(fd) }
        var addr = sockaddr_in()
        addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        addr.sin_family = sa_family_t(AF_INET)
        addr.sin_port = 0
        addr.sin_addr = in_addr(s_addr: inet_addr("127.0.0.1"))
        let bindRc = withUnsafePointer(to: &addr) { ptr in
            ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sa in
                Darwin.bind(fd, sa, socklen_t(MemoryLayout<sockaddr_in>.size))
            }
        }
        guard bindRc == 0 else { return port + 1 }
        var bound = sockaddr_in()
        var len = socklen_t(MemoryLayout<sockaddr_in>.size)
        let nameRc = withUnsafeMutablePointer(to: &bound) { ptr in
            ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sa in
                Darwin.getsockname(fd, sa, &len)
            }
        }
        guard nameRc == 0 else { return port + 1 }
        let resolved = Int(UInt16(bigEndian: bound.sin_port))
        return resolved > 0 ? resolved : port + 1
    }

    private func waitForPortReleased(_ port: Int, timeout: TimeInterval, completion: @escaping (Bool) -> Void) {
        let deadline = Date().addingTimeInterval(timeout)
        func probe() {
            if canBindLocalPort(port) {
                completion(true)
                return
            }
            if Date() >= deadline {
                completion(false)
                return
            }
            DispatchQueue.global().asyncAfter(deadline: .now() + 0.1) {
                probe()
            }
        }
        DispatchQueue.global().async { probe() }
    }

    private func ensureBackendAndLoad() {
        probeBackend { [weak self] identity in
            guard let self = self else { return }
            guard let identity = identity else {
                DispatchQueue.main.async {
                    self.startBackendProcess()
                    self.pollHealth(attemptsLeft: 80)
                }
                return
            }
            if self.isOtherSonoraAppAlive(launcherPid: identity.launcherPid) {
                // A still-running sibling Sonora.app owns this backend; share it.
                DispatchQueue.main.async { self.loadStudioURL() }
                return
            }
            // Stale/orphan backend (e.g. started outside our app or left by an older build).
            self.fetchAddonTaskActive { taskActive in
                let decision = decideExistingBackend(
                    launcherIsLiveOtherApp: false,
                    taskActive: taskActive
                )
                if decision == .avoidBusyOrphan {
                    // Never kill a backend that is mid-generation (or whose task state is unknown):
                    // leave it running and bring up our own backend on a separate local port.
                    DispatchQueue.main.async {
                        self.port = self.allocateFreeLocalPort()
                        self.startBackendProcess()
                        self.pollHealth(attemptsLeft: 80)
                    }
                    return
                }
                // Idle orphan: terminate gracefully, then reclaim the port (or fall back to a free one).
                self.terminateBackendPid(identity.pid)
                self.waitForPortReleased(self.port, timeout: 3.0) { released in
                    DispatchQueue.main.async {
                        if !released {
                            self.port = self.allocateFreeLocalPort()
                        }
                        self.startBackendProcess()
                        self.pollHealth(attemptsLeft: 80)
                    }
                }
            }
        }
    }

    private func checkHealth(completion: @escaping (Bool) -> Void) {
        probeBackend { identity in
            completion(identity != nil)
        }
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
        PROJ_DIR=\(qDir)
        LOG_FILE=\(qLog)
        export PORT=\(port)
        export SONORA_LAUNCHER_PID=\(getpid())
        cd "$PROJ_DIR" || exit 1
        if [ -x "$PROJ_DIR/.venv/bin/python" ]; then
          PY="$PROJ_DIR/.venv/bin/python"
        else
          PY="$(command -v python3 || true)"
        fi
        if [ -z "$PY" ]; then
          echo "Sonora launcher error: python3 not found" >> "$LOG_FILE"
          exit 127
        fi
        exec "$PY" -c 'import os, sys; os.setpgrp(); os.execv(sys.argv[1], sys.argv[1:])' "$PY" "$PROJ_DIR/server.py" >> "$LOG_FILE" 2>&1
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
                        self.loadStudioURL()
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
        if #available(macOS 12.0, *) {
            guard isAllowedAppOrigin(message.frameInfo.securityOrigin) else {
                return
            }
        } else {
            guard isAllowedAppURL(message.webView?.url) else {
                return
            }
        }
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
            } else if action == "setTheme", let theme = body["theme"] as? String {
                DispatchQueue.main.async { [weak self] in
                    guard let self = self, let win = self.window else { return }
                    let light = theme == "light"
                    win.appearance = NSAppearance(named: light ? .aqua : .darkAqua)
                    let bg = light
                        ? NSColor(red: 242.0 / 255.0, green: 243.0 / 255.0, blue: 246.0 / 255.0, alpha: 1.0)
                        : NSColor(red: 8.0 / 255.0, green: 9.0 / 255.0, blue: 13.0 / 255.0, alpha: 1.0)
                    win.backgroundColor = bg
                    win.contentView?.layer?.backgroundColor = bg.cgColor
                }
            }
            return
        }

        guard message.name == "saveFile",
              let body = message.body as? [String: Any],
              let rawFilename = body["filename"] as? String,
              let b64 = body["base64"] as? String,
              b64.utf8.count <= 256 * 1024 * 1024,
              let data = Data(base64Encoded: b64) else {
            return
        }
        let filename = (rawFilename as NSString).lastPathComponent.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !filename.isEmpty, filename != ".", filename != ".." else {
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
        if isAllowedAppOrigin(origin) {
            decisionHandler(.grant)
        } else {
            decisionHandler(.deny)
        }
    }

    // MARK: - WKNavigationDelegate & WKDownloadDelegate
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if let url = navigationAction.request.url {
            let scheme = url.scheme?.lowercased() ?? ""
            if scheme == "http" || scheme == "https" {
                if isAllowedAppURL(url) {
                    decisionHandler(.allow)
                    return
                }
                if !isLoopbackHost(url.host) {
                    NSWorkspace.shared.open(url)
                }
                decisionHandler(.cancel)
                return
            }
            if scheme == "about" || scheme == "blob" || scheme == "data" {
                decisionHandler(.allow)
                return
            }
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    private func revealWebViewSmoothly() {
        if hasRevealedWebView {
            webView.alphaValue = 1.0
            webView.isHidden = false
            return
        }
        if revealScheduled { return }
        revealScheduled = true
        let elapsed = ProcessInfo.processInfo.systemUptime - splashShownAt
        let waitSec = max(0.0, 0.76 - elapsed)
        DispatchQueue.main.asyncAfter(deadline: .now() + waitSec) { [weak self] in
            guard let self = self else { return }
            self.hasRevealedWebView = true
            self.webView.isHidden = false
            guard let splash = self.splashView else {
                self.webView.alphaValue = 1.0
                return
            }
            NSAnimationContext.runAnimationGroup({ ctx in
                ctx.duration = 0.40
                ctx.timingFunction = CAMediaTimingFunction(controlPoints: 0.16, 1.0, 0.3, 1.0)
                splash.animator().alphaValue = 0.0
                self.webView.animator().alphaValue = 1.0
            }, completionHandler: { [weak self] in
                splash.removeFromSuperview()
                self?.splashView = nil
            })
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        revealWebViewSmoothly()
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        revealWebViewSmoothly()
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        revealWebViewSmoothly()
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
