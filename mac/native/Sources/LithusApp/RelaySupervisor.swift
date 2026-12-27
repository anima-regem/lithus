import Darwin
import Foundation

@MainActor
final class RelaySupervisor {
    let port: Int
    let logURL = FileManager.default.homeDirectoryForCurrentUser
        .appendingPathComponent("Library/Logs/Lithus/lithus.log")
    var onFailure: ((String) -> Void)?

    var dashboardURL: URL { URL(string: "http://127.0.0.1:\(port)")! }

    private let environment: [String: String]
    private var relay: Process?
    private var pidURL: URL { logURL.deletingLastPathComponent().appendingPathComponent("node.pid") }

    init(environment: [String: String] = ProcessInfo.processInfo.environment) {
        self.environment = environment
        port = environment["DASHBOARD_PORT"].flatMap(Int.init).flatMap { (1...65535).contains($0) ? $0 : nil } ?? 8766
    }

    func start() throws {
        guard relay == nil, environment["LITHUS_EXTERNAL_RELAY"] != "1",
              let resources = Bundle.main.resourceURL else { return }
        let app = resources.appendingPathComponent("app", isDirectory: true)
        let files = FileManager.default
        guard files.fileExists(atPath: app.appendingPathComponent("dist/src/index.js").path) else { return }

        #if arch(arm64)
        let architecture = "arm64"
        #else
        let architecture = "x86_64"
        #endif
        let runtime = resources.appendingPathComponent("runtime/\(architecture)", isDirectory: true)
        let node = runtime.appendingPathComponent("node")
        let mirroring = runtime.appendingPathComponent("scrcpy", isDirectory: true)
        let process = Process()
        process.executableURL = node
        process.currentDirectoryURL = app
        process.arguments = ["dist/src/index.js", "--no-open"]
        var childEnvironment = environment
        let inheritedPath = environment["PATH"] ?? "/usr/bin:/bin:/usr/sbin:/sbin"
        childEnvironment["PATH"] = "\(mirroring.path):/opt/homebrew/bin:/usr/local/bin:\(inheritedPath)"
        childEnvironment["ADB"] = mirroring.appendingPathComponent("adb").path
        childEnvironment["SCRCPY_SERVER_PATH"] = mirroring.appendingPathComponent("scrcpy-server").path
        childEnvironment["LITHUS_NATIVE_NOTIFICATIONS"] = "1"
        process.environment = childEnvironment

        try files.createDirectory(at: logURL.deletingLastPathComponent(), withIntermediateDirectories: true,
                                  attributes: [.posixPermissions: 0o700])
        if !files.fileExists(atPath: logURL.path) {
            try Data().write(to: logURL, options: .withoutOverwriting)
        }
        try files.setAttributes([.posixPermissions: 0o600], ofItemAtPath: logURL.path)
        let log = try FileHandle(forWritingTo: logURL)
        defer { try? log.close() }
        try log.seekToEnd()
        try recoverRelay(at: node)
        process.standardOutput = log
        process.standardError = log
        process.terminationHandler = { [weak self] process in
            Task { @MainActor in
                guard let self, self.relay === process else { return }
                self.relay = nil
                self.removePID(for: process.processIdentifier)
                self.onFailure?("The Lithus relay stopped unexpectedly (status \(process.terminationStatus)).")
            }
        }

        try process.run()
        relay = process
        do {
            try Data("\(process.processIdentifier)\n".utf8).write(to: pidURL, options: .atomic)
        } catch {
            stop()
            throw error
        }
    }

    func stop() {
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

    private func savedPID() -> pid_t? {
        let raw = try? String(contentsOf: pidURL, encoding: .utf8)
        return raw.flatMap { pid_t($0.trimmingCharacters(in: .whitespacesAndNewlines)) }
    }

    private func removePID(for pid: pid_t) {
        if savedPID() == pid {
            try? FileManager.default.removeItem(at: pidURL)
        }
    }

    private func recoverRelay(at node: URL) throws {
        guard let pid = savedPID(), pid > 1 else { return }
        let nodePath = node.resolvingSymlinksInPath().path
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
        if waitForExit(timeout: 2, whileRunning: matchesRelay) { return }
        if matchesRelay() { kill(pid, SIGKILL) }
        guard waitForExit(timeout: 1, whileRunning: matchesRelay) else {
            throw CocoaError(.fileWriteUnknown, userInfo: [
                NSLocalizedDescriptionKey: "Could not stop the previous Lithus relay.",
            ])
        }
    }

    private func waitForExit(timeout: TimeInterval, whileRunning isRunning: () -> Bool) -> Bool {
        let deadline = ProcessInfo.processInfo.systemUptime + timeout
        while isRunning() {
            if ProcessInfo.processInfo.systemUptime >= deadline { return false }
            Thread.sleep(forTimeInterval: 0.05)
        }
        return true
    }
}
