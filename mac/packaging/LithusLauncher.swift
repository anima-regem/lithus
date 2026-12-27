import Cocoa

final class LithusLauncher: NSObject, NSApplicationDelegate {
    private var relay: Process?
    private var statusItem: NSStatusItem?
    private let logURL = FileManager.default.homeDirectoryForCurrentUser
        .appendingPathComponent("Library/Logs/Lithus/lithus.log")

    func applicationDidFinishLaunching(_ notification: Notification) {
        let mainMenu = NSMenu()
        let appMenu = NSMenuItem()
        appMenu.submenu = makeMenu()
        mainMenu.addItem(appMenu)
        NSApp.mainMenu = mainMenu

        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        item.button?.title = "Lithus"
        item.menu = makeMenu()
        statusItem = item

        do {
            try startRelay()
        } catch {
            showRelayError(error.localizedDescription)
        }
    }

    private func makeMenu() -> NSMenu {
        let menu = NSMenu(title: "Lithus")
        menu.addItem(withTitle: "Open Dashboard", action: #selector(openDashboard), keyEquivalent: "").target = self
        menu.addItem(withTitle: "View Logs", action: #selector(viewLogs), keyEquivalent: "").target = self
        menu.addItem(.separator())
        menu.addItem(withTitle: "Quit Lithus", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q").target = NSApp
        return menu
    }

    private func startRelay() throws {
        let resources = Bundle.main.resourceURL!
        let app = resources.appendingPathComponent("app", isDirectory: true)
        #if arch(arm64)
        let runtimeArch = "arm64"
        #else
        let runtimeArch = "x86_64"
        #endif
        let process = Process()
        process.executableURL = resources.appendingPathComponent("runtime/\(runtimeArch)/node")
        process.currentDirectoryURL = app
        process.arguments = [app.appendingPathComponent("dist/src/index.js").path]
        var environment = ProcessInfo.processInfo.environment
        let inheritedPath = environment["PATH"] ?? "/usr/bin:/bin:/usr/sbin:/sbin"
        environment["PATH"] = "/opt/homebrew/bin:/usr/local/bin:\(inheritedPath)"
        process.environment = environment

        let files = FileManager.default
        try files.createDirectory(at: logURL.deletingLastPathComponent(), withIntermediateDirectories: true,
                                  attributes: [.posixPermissions: 0o700])
        if !files.fileExists(atPath: logURL.path) {
            try Data().write(to: logURL, options: .withoutOverwriting)
        }
        try files.setAttributes([.posixPermissions: 0o600], ofItemAtPath: logURL.path)
        let log = try FileHandle(forWritingTo: logURL)
        defer { log.closeFile() }
        try log.seekToEnd()
        process.standardOutput = log
        process.standardError = log
        process.terminationHandler = { [weak self] process in
            DispatchQueue.main.async {
                guard let self = self, self.relay === process else { return }
                self.relay = nil
                self.showRelayError("The Lithus server stopped unexpectedly (status \(process.terminationStatus)).")
            }
        }
        try process.run()
        relay = process
    }

    @objc private func openDashboard() {
        let port = ProcessInfo.processInfo.environment["DASHBOARD_PORT"].flatMap(Int.init) ?? 8766
        if let url = URL(string: "http://127.0.0.1:\(port)") {
            NSWorkspace.shared.open(url)
        }
    }

    @objc private func viewLogs() {
        NSWorkspace.shared.open(logURL)
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        openDashboard()
        return false
    }

    func applicationWillTerminate(_ notification: Notification) {
        guard let process = relay else { return }
        relay = nil
        guard process.isRunning else { return }
        process.terminate()
        let deadline = ProcessInfo.processInfo.systemUptime + 5
        while process.isRunning && ProcessInfo.processInfo.systemUptime < deadline {
            Thread.sleep(forTimeInterval: 0.05)
        }
        if process.isRunning {
            kill(process.processIdentifier, SIGKILL)
        }
        process.waitUntilExit()
    }

    private func showRelayError(_ details: String) {
        let alert = NSAlert()
        alert.alertStyle = .critical
        alert.messageText = "Lithus couldn’t run"
        alert.informativeText = "\(details)\n\nLog: \(logURL.path)"
        alert.addButton(withTitle: "Quit Lithus")
        NSApp.activate(ignoringOtherApps: true)
        alert.runModal()
        NSApp.terminate(nil)
    }
}

let app = NSApplication.shared
let launcher = LithusLauncher()
app.setActivationPolicy(.regular)
app.delegate = launcher
app.run()
