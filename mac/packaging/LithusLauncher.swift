import Cocoa
import Darwin

final class LithusLauncher: NSObject, NSApplicationDelegate {
    private var relay: Process?
    private var statusItem: NSStatusItem?
    private let logURL = FileManager.default.homeDirectoryForCurrentUser
        .appendingPathComponent("Library/Logs/Lithus/lithus.log")
    private var pidURL: URL { logURL.deletingLastPathComponent().appendingPathComponent("node.pid") }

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
        let runtime = resources.appendingPathComponent("runtime/\(runtimeArch)", isDirectory: true)
        let nodeURL = runtime.appendingPathComponent("node")
        let mirroring = runtime.appendingPathComponent("scrcpy", isDirectory: true)
        let process = Process()
        process.executableURL = nodeURL
        process.currentDirectoryURL = app
        process.arguments = [app.appendingPathComponent("dist/src/index.js").path]
        var environment = ProcessInfo.processInfo.environment
        let inheritedPath = environment["PATH"] ?? "/usr/bin:/bin:/usr/sbin:/sbin"
        environment["PATH"] = "\(mirroring.path):/opt/homebrew/bin:/usr/local/bin:\(inheritedPath)"
        environment["ADB"] = mirroring.appendingPathComponent("adb").path
        environment["SCRCPY_SERVER_PATH"] = mirroring.appendingPathComponent("scrcpy-server").path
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
        try recoverRelay(at: nodeURL)
        process.standardOutput = log
        process.standardError = log
        process.terminationHandler = { [weak self] process in
            DispatchQueue.main.async {
                guard let self = self, self.relay === process else { return }
                self.relay = nil
                self.removePID(for: process.processIdentifier)
                self.showRelayError("The Lithus server stopped unexpectedly (status \(process.terminationStatus)).")
            }
        }
        try process.run()
        relay = process
        do {
            try Data("\(process.processIdentifier)\n".utf8).write(to: pidURL, options: .atomic)
        } catch {
            stopRelay()
            throw error
        }
    }

    private func savedPID() -> pid_t? {
        let raw = try? String(contentsOf: pidURL, encoding: .utf8)
        return raw.flatMap { pid_t($0.trimmingCharacters(in: .whitespacesAndNewlines)) }
    }

    private func removePID(for pid: pid_t) {
        if savedPID() == pid {
            try? FileManager.default.removeItem(at: pidURL)
        }
    }

    private func recoverRelay(at nodeURL: URL) throws {
        guard let pid = savedPID(), pid > 1 else { return }
        let nodePath = nodeURL.resolvingSymlinksInPath().path
        func matchesRelay() -> Bool {
            var buffer = [CChar](repeating: 0, count: 4 * Int(MAXPATHLEN))
            let length = buffer.withUnsafeMutableBytes { bytes in
                proc_pidpath(pid, bytes.baseAddress, UInt32(bytes.count))
            }
            guard length > 0 else { return false }
            let runningPath = String(cString: buffer)
            return runningPath == nodePath
                || runningPath.hasSuffix("/Lithus.app/Contents/Resources/runtime/arm64/node")
                || runningPath.hasSuffix("/Lithus.app/Contents/Resources/runtime/x86_64/node")
        }
        guard matchesRelay() else { return }
        kill(pid, SIGTERM)
        if waitForExit(timeout: 2, whileRunning: matchesRelay) {
            return
        }
        if matchesRelay() {
            kill(pid, SIGKILL)
        }
        guard waitForExit(timeout: 1, whileRunning: matchesRelay) else {
            throw CocoaError(.fileWriteUnknown, userInfo: [
                NSLocalizedDescriptionKey: "Could not stop the previous Lithus server."
            ])
        }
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
        stopRelay()
    }

    private func waitForExit(timeout: TimeInterval, whileRunning isRunning: () -> Bool) -> Bool {
        let deadline = ProcessInfo.processInfo.systemUptime + timeout
        while isRunning() {
            if ProcessInfo.processInfo.systemUptime >= deadline { return false }
            Thread.sleep(forTimeInterval: 0.05)
        }
        return true
    }

    private func stopRelay() {
        guard let process = relay else { return }
        relay = nil
        defer { removePID(for: process.processIdentifier) }
        guard process.isRunning else { return }
        process.terminate()
        if !waitForExit(timeout: 5, whileRunning: { process.isRunning }) && process.isRunning {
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
