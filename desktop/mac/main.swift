// MAXMIND for macOS: a small native shell. It starts the bundled Node server on this Mac only and shows it in a
// borderless-looking window (no traffic lights: the page draws its own liquid controls, see public/js/desktop.js).
import Cocoa
import WebKit

final class DragBar: NSView { // the top strip of the window moves it (double click zooms); the orbs on the left stay clickable
    override func mouseDown(with e: NSEvent) { if e.clickCount == 2 { window?.zoom(nil) } else { window?.performDrag(with: e) } }
    override var mouseDownCanMoveWindow: Bool { true }
}

final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKScriptMessageHandler, WKUIDelegate, WKNavigationDelegate {
    var window: NSWindow!; var web: WKWebView!; var node: Process?; var port = 0; var token = ""; var ready = false; var pending: String?
    let home = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/MAXMIND")

    func applicationDidFinishLaunching(_ n: Notification) {
        try? FileManager.default.createDirectory(at: home, withIntermediateDirectories: true)
        token = (0..<32).map { _ in String(format: "%02x", UInt8.random(in: 0...255)) }.joined(); port = freePort()
        makeWindow(); startServer(); installCommand()
    }
    /// Links the "maxmind" terminal command into a folder that is already on PATH and that this user can write to
    /// (Homebrew's bin on most Macs). Nothing is changed when no such folder exists.
    func installCommand() {
        guard let src = Bundle.main.resourceURL?.appendingPathComponent("maxmind").path, FileManager.default.isExecutableFile(atPath: src) else { return }
        for dir in ["/opt/homebrew/bin", "/usr/local/bin"] where FileManager.default.isWritableFile(atPath: dir) {
            let dst = dir + "/maxmind"
            if let cur = try? FileManager.default.destinationOfSymbolicLink(atPath: dst), cur == src { return }
            if FileManager.default.fileExists(atPath: dst) { if (try? FileManager.default.destinationOfSymbolicLink(atPath: dst)) == nil { return } ; try? FileManager.default.removeItem(atPath: dst) }
            if (try? FileManager.default.createSymbolicLink(atPath: dst, withDestinationPath: src)) != nil { return }
        }
    }
    func freePort() -> Int {
        let s = socket(AF_INET, SOCK_STREAM, 0); defer { Darwin.close(s) }
        var a = sockaddr_in(); a.sin_len = UInt8(MemoryLayout<sockaddr_in>.size); a.sin_family = sa_family_t(AF_INET); a.sin_addr.s_addr = inet_addr("127.0.0.1"); a.sin_port = 0
        var len = socklen_t(MemoryLayout<sockaddr_in>.size)
        _ = withUnsafePointer(to: &a) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { Darwin.bind(s, $0, len) } }
        _ = withUnsafeMutablePointer(to: &a) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { Darwin.getsockname(s, $0, &len) } }
        return Int(UInt16(bigEndian: a.sin_port))
    }
    func startServer() {
        let res = Bundle.main.resourceURL!; let p = Process()
        p.executableURL = res.appendingPathComponent("node"); p.arguments = [res.appendingPathComponent("app/desktop/main.js").path]; p.currentDirectoryURL = res.appendingPathComponent("app")
        var env = ProcessInfo.processInfo.environment
        env["MAXMIND_HOME"] = home.path; env["PORT"] = String(port); env["HOST"] = "127.0.0.1"; env["MAXMIND_DESKTOP_TOKEN"] = token; env["COOKIE_SECURE"] = "0"; env["ALLOW_INSECURE_LOCAL"] = "1"
        p.environment = env
        let log = home.appendingPathComponent("server.log"); FileManager.default.createFile(atPath: log.path, contents: nil)
        if let h = try? FileHandle(forWritingTo: log) { p.standardOutput = h; p.standardError = h }
        p.terminationHandler = { pr in DispatchQueue.main.async { if !self.ready { self.fail("The server stopped (code \(pr.terminationStatus)). See \(log.path)") } } }
        do { try p.run(); node = p } catch { fail(error.localizedDescription); return }
        poll(0)
    }
    func poll(_ n: Int) {
        guard n < 300 else { fail("The server did not start."); return }
        var rq = URLRequest(url: URL(string: "http://127.0.0.1:\(port)/api/health")!); rq.timeoutInterval = 1
        URLSession.shared.dataTask(with: rq) { _, r, _ in
            DispatchQueue.main.async {
                if (r as? HTTPURLResponse)?.statusCode == 200 { self.ready = true; self.load(self.pending) } else { DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { self.poll(n + 1) } }
            }
        }.resume()
    }
    func load(_ folder: String?) {
        var u = "http://127.0.0.1:\(port)/api/auth/desktop?t=\(token)"
        if let f = folder, let e = f.addingPercentEncoding(withAllowedCharacters: .alphanumerics) { u += "&folder=" + e }
        web.load(URLRequest(url: URL(string: u)!))
    }
    func fail(_ msg: String) { let a = NSAlert(); a.messageText = "MAXMIND could not start"; a.informativeText = msg; a.runModal(); NSApp.terminate(nil) }

    func makeWindow() {
        let scr = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: min(1280, scr.width - 60), height: min(820, scr.height - 60)), styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
        window.titlebarAppearsTransparent = true; window.titleVisibility = .hidden; window.title = "MAXMIND AI"
        for b in [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton] { window.standardWindowButton(b)?.isHidden = true }
        window.backgroundColor = NSColor(red: 0.047, green: 0.035, blue: 0.086, alpha: 1); window.minSize = NSSize(width: 720, height: 480); window.delegate = self
        window.center(); window.setFrameAutosaveName("MAXMIND")
        let cfg = WKWebViewConfiguration(); cfg.userContentController.add(self, name: "mm")
        web = WKWebView(frame: window.contentView!.bounds, configuration: cfg); web.autoresizingMask = [.width, .height]; web.uiDelegate = self; web.navigationDelegate = self
        web.setValue(false, forKey: "drawsBackground")
        web.loadHTMLString("<html><body style='margin:0;background:#0c0916;color:#c4b5fd;font:600 22px -apple-system;display:grid;place-items:center;height:100vh'>MAXMIND AI</body></html>", baseURL: nil)
        window.contentView!.addSubview(web)
        let bar = DragBar(frame: NSRect(x: 110, y: window.contentView!.bounds.height - 40, width: window.contentView!.bounds.width - 110, height: 40)); bar.autoresizingMask = [.width, .minYMargin]
        window.contentView!.addSubview(bar, positioned: .above, relativeTo: web)
        window.makeKeyAndOrderFront(nil); NSApp.activate(ignoringOtherApps: true)
    }
    func push() { let s = window.isZoomed ? "maximized" : "normal"; web.evaluateJavaScript("window.__mmHost&&__mmHost({state:'\(s)',focus:\(window.isKeyWindow)})", completionHandler: nil) }
    func windowDidResize(_ n: Notification) { push() }
    func windowDidBecomeKey(_ n: Notification) { push() }
    func windowDidResignKey(_ n: Notification) { push() }

    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) {
        guard let d = m.body as? [String: Any], let t = d["t"] as? String else { return }
        switch t { case "close": NSApp.terminate(nil); case "min": window.miniaturize(nil); case "max": window.zoom(nil); case "ready": push(); default: break }
    }
    func webView(_ w: WKWebView, createWebViewWith c: WKWebViewConfiguration, for a: WKNavigationAction, windowFeatures f: WKWindowFeatures) -> WKWebView? { if let u = a.request.url { NSWorkspace.shared.open(u) }; return nil }
    func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if #available(macOS 11.3, *), a.shouldPerformDownload { decisionHandler(.download); return }
        if let u = a.request.url, let h = u.host, h != "127.0.0.1", u.scheme == "http" || u.scheme == "https", a.targetFrame?.isMainFrame ?? false { NSWorkspace.shared.open(u); decisionHandler(.cancel); return }
        decisionHandler(.allow)
    }
    func webView(_ w: WKWebView, decidePolicyFor r: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        if #available(macOS 11.3, *), !r.canShowMIMEType { decisionHandler(.download); return }
        decisionHandler(.allow)
    }
    @available(macOS 12.0, *)
    func webView(_ w: WKWebView, requestMediaCapturePermissionFor o: WKSecurityOrigin, initiatedByFrame f: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) { decisionHandler(o.host == "127.0.0.1" ? .grant : .deny) }

    func application(_ app: NSApplication, open urls: [URL]) { // a folder dropped on the Dock icon
        guard let f = urls.first(where: { $0.hasDirectoryPath })?.path else { return }
        if ready { web.load(URLRequest(url: URL(string: "http://127.0.0.1:\(port)/#/code?folder=" + (f.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? ""))!)) } else { pending = f }
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ a: NSApplication) -> Bool { true }
    func applicationWillTerminate(_ n: Notification) { node?.terminate() }
}

@available(macOS 11.3, *)
extension AppDelegate: WKDownloadDelegate {
    func webView(_ w: WKWebView, navigationAction a: WKNavigationAction, didBecome d: WKDownload) { d.delegate = self }
    func webView(_ w: WKWebView, navigationResponse r: WKNavigationResponse, didBecome d: WKDownload) { d.delegate = self }
    func download(_ d: WKDownload, decideDestinationUsing r: URLResponse, suggestedFilename n: String, completionHandler: @escaping (URL?) -> Void) {
        let dir = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask)[0]; var u = dir.appendingPathComponent(n); var i = 1
        while FileManager.default.fileExists(atPath: u.path) { u = dir.appendingPathComponent("\(i)-" + n); i += 1 }
        completionHandler(u)
    }
    func downloadDidFinish(_ d: WKDownload) { NSWorkspace.shared.activateFileViewerSelecting([FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask)[0]]) }
}

func makeMenu() -> NSMenu {
    let main = NSMenu(); let appItem = NSMenuItem(); main.addItem(appItem); let app = NSMenu()
    app.addItem(withTitle: "Hide MAXMIND", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
    app.addItem(withTitle: "Quit MAXMIND", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q"); appItem.submenu = app
    let editItem = NSMenuItem(); main.addItem(editItem); let edit = NSMenu(title: "Edit")
    edit.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z"); edit.addItem(withTitle: "Redo", action: Selector(("redo:")), keyEquivalent: "Z"); edit.addItem(.separator())
    edit.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x"); edit.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
    edit.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v"); edit.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
    editItem.submenu = edit
    let winItem = NSMenuItem(); main.addItem(winItem); let win = NSMenu(title: "Window")
    win.addItem(withTitle: "Minimize", action: #selector(NSWindow.miniaturize(_:)), keyEquivalent: "m"); win.addItem(withTitle: "Zoom", action: #selector(NSWindow.zoom(_:)), keyEquivalent: "")
    win.addItem(withTitle: "Close", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w"); winItem.submenu = win
    return main
}

let app = NSApplication.shared; let delegate = AppDelegate()
app.delegate = delegate; app.setActivationPolicy(.regular); app.mainMenu = makeMenu(); app.run()
