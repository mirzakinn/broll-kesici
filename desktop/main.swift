// B-roll kesici as a Mac app: a native window around the same local web interface.
// It starts server.py as a child process and shows it with the system's own WebKit.
import AppKit
import WebKit

// Fixed port: the page keeps clip lists in local storage, which belongs to one address.
// It differs from the browser version's port (8765), so both can be open.
let port = 8767
let baseURL = URL(string: "http://127.0.0.1:\(port)/")!
let background = NSColor(srgbRed: 0x13 / 255, green: 0x15 / 255, blue: 0x18 / 255, alpha: 1)

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate,
                         WKNavigationDelegate, WKScriptMessageHandlerWithReply {
    private var window: NSWindow!
    private var webView: WKWebView!
    private let server = Process()
    private let lifeline = Pipe()  // the server exits when this closes, even after a crash
    private let instance = UUID().uuidString
    private var exporting = false
    private var quitting = false

    private var dataDir: URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("B-roll kesici")
    }
    private var logFile: URL { dataDir.appendingPathComponent("server.log") }

    // MARK: life cycle

    func applicationDidFinishLaunching(_ notification: Notification) {
        buildMenu()
        buildWindow()
        do {
            try startServer()
            Task { await openWhenReady() }
        } catch {
            fail(error.localizedDescription)
        }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    func windowShouldClose(_ sender: NSWindow) -> Bool { !warnIfExporting() }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        if warnIfExporting() { return .terminateCancel }
        quitting = true
        return .terminateNow
    }

    func applicationWillTerminate(_ notification: Notification) {
        try? lifeline.fileHandleForWriting.close()
    }

    private func warnIfExporting() -> Bool {
        guard exporting else { return false }
        let alert = NSAlert()
        alert.messageText = "Klipler kaydediliyor"
        alert.informativeText = "Kayıt bitince uygulamayı kapatabilirsin."
        alert.runModal()
        return true
    }

    // MARK: server

    private func startServer() throws {
        let fm = FileManager.default
        try fm.createDirectory(at: dataDir, withIntermediateDirectories: true)
        fm.createFile(atPath: logFile.path, contents: nil)
        let log = try FileHandle(forWritingTo: logFile)

        // apps opened from Finder do not get Homebrew's folders in PATH
        var env = ProcessInfo.processInfo.environment
        env["PATH"] = "/opt/homebrew/bin:/usr/local/bin:" + (env["PATH"] ?? "/usr/bin:/bin")
        env["PYTHONDONTWRITEBYTECODE"] = "1"  // writing into the app would break its signature
        env["PYTHONUNBUFFERED"] = "1"
        env["BROLL_INSTANCE"] = instance

        let script = Bundle.main.resourceURL!.appendingPathComponent("app/server.py")
        server.executableURL = URL(fileURLWithPath: "/usr/bin/env")
        server.arguments = ["python3", script.path, "--port", "\(port)",
                            "--data", dataDir.path, "--exit-with-parent"]
        server.environment = env
        server.standardInput = lifeline
        server.standardOutput = log
        server.standardError = log
        server.terminationHandler = { [weak self] _ in
            Task { @MainActor in
                guard let self, !self.quitting else { return }
                let text = (try? String(contentsOf: self.logFile, encoding: .utf8)) ?? ""
                self.fail(String(text.suffix(600)).trimmingCharacters(in: .whitespacesAndNewlines))
            }
        }
        try server.run()
    }

    private func openWhenReady() async {
        for _ in 0..<100 {
            guard server.isRunning else { return }  // terminationHandler shows the reason
            if await isOurServer() {
                webView.load(URLRequest(url: baseURL))
                return
            }
            try? await Task.sleep(nanoseconds: 150_000_000)
        }
        fail("Sunucu zamanında başlamadı.")
    }

    /// Another program could already be using the port, so check that the answer is from our server.
    private func isOurServer() async -> Bool {
        var request = URLRequest(url: baseURL.appendingPathComponent("api/config"))
        request.timeoutInterval = 2
        guard let (data, _) = try? await URLSession.shared.data(for: request),
              let config = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return false }
        return config["instance"] as? String == instance
    }

    private func fail(_ message: String) {
        guard !quitting else { return }
        quitting = true
        let alert = NSAlert()
        alert.alertStyle = .critical
        alert.messageText = "B-roll kesici çalıştırılamadı"
        alert.informativeText = message.isEmpty ? "Ayrıntılar: \(logFile.path)" : message
        alert.runModal()
        NSApp.terminate(nil)
    }

    // MARK: window

    private func buildWindow() {
        let config = WKWebViewConfiguration()
        config.mediaTypesRequiringUserActionForPlayback = []
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "app")

        webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = self
        webView.underPageBackgroundColor = background

        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1440, height: 900),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable],
                          backing: .buffered, defer: false)
        window.title = "B-roll kesici"
        window.appearance = NSAppearance(named: .darkAqua)
        window.backgroundColor = background
        window.titlebarAppearsTransparent = true
        window.isReleasedWhenClosed = false
        window.minSize = NSSize(width: 1000, height: 640)
        window.contentView = webView
        window.delegate = self
        window.center()
        window.setFrameAutosaveName("main")
        window.makeKeyAndOrderFront(nil)
        window.makeFirstResponder(webView)
        NSApp.activate(ignoringOtherApps: true)
    }

    /// Only the local interface opens in the window; any other link goes to the browser.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard let url = action.request.url else { return .cancel }
        if url.host == baseURL.host && url.port == baseURL.port { return .allow }
        if url.scheme == "http" || url.scheme == "https" { NSWorkspace.shared.open(url) }
        return .cancel
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        exporting = false
        webView.reload()
    }

    // MARK: messages from the page (see `desktop` in app.js)

    func userContentController(_ controller: WKUserContentController,
                               didReceive message: WKScriptMessage) async -> (Any?, String?) {
        guard message.frameInfo.isMainFrame, let body = message.body as? [String: Any] else {
            return (nil, "invalid message")
        }
        switch body["action"] as? String {
        case "pickFolder":
            return (await pickFolder(start: body["start"] as? String) ?? NSNull(), nil)
        case "exporting":
            exporting = body["value"] as? Bool ?? false
            return (NSNull(), nil)
        default:
            return (nil, "unknown action")
        }
    }

    private func pickFolder(start: String?) async -> String? {
        let panel = NSOpenPanel()
        panel.canChooseFiles = false
        panel.canChooseDirectories = true
        panel.canCreateDirectories = true
        panel.message = "B-roll kliplerinin kaydedileceği klasörü seç"
        panel.prompt = "Seç"
        let folder = start.flatMap { $0.isEmpty ? nil : $0 } ?? "/Volumes"
        panel.directoryURL = URL(fileURLWithPath: folder)
        return await panel.beginSheetModal(for: window) == .OK ? panel.url?.path : nil
    }

    // MARK: menu (without an Edit menu, copy and paste do not work in text fields)

    private func buildMenu() {
        let main = NSMenu()
        func add(_ title: String, _ items: [NSMenuItem]) {
            let menu = NSMenu(title: title)
            items.forEach(menu.addItem)
            let holder = NSMenuItem()
            holder.submenu = menu
            main.addItem(holder)
        }
        func item(_ title: String, _ action: Selector, _ key: String,
                  _ modifiers: NSEvent.ModifierFlags = .command) -> NSMenuItem {
            let entry = NSMenuItem(title: title, action: action, keyEquivalent: key)
            entry.keyEquivalentModifierMask = modifiers
            return entry
        }
        add("B-roll kesici", [
            item("B-roll kesici Hakkında", #selector(NSApplication.orderFrontStandardAboutPanel(_:)), ""),
            .separator(),
            item("Gizle", #selector(NSApplication.hide(_:)), "h"),
            item("Diğerlerini Gizle", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]),
            .separator(),
            item("Çık", #selector(NSApplication.terminate(_:)), "q"),
        ])
        add("Düzen", [
            item("Geri Al", Selector(("undo:")), "z"),
            item("Yinele", Selector(("redo:")), "z", [.command, .shift]),
            .separator(),
            item("Kes", #selector(NSText.cut(_:)), "x"),
            item("Kopyala", #selector(NSText.copy(_:)), "c"),
            item("Yapıştır", #selector(NSText.paste(_:)), "v"),
            item("Tümünü Seç", #selector(NSText.selectAll(_:)), "a"),
        ])
        add("Pencere", [
            item("Küçült", #selector(NSWindow.performMiniaturize(_:)), "m"),
            item("Tam Ekran", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control]),
            item("Kapat", #selector(NSWindow.performClose(_:)), "w"),
        ])
        NSApp.mainMenu = main
    }
}

MainActor.assumeIsolated {
    let app = NSApplication.shared
    let delegate = AppDelegate()
    app.setActivationPolicy(.regular)
    app.delegate = delegate
    withExtendedLifetime(delegate) { app.run() }  // NSApplication keeps its delegate weakly
}
