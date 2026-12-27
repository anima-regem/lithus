import AppKit
import LithusCore
import Observation

@main
enum LithusApp {
    @MainActor
    static func main() {
        let application = NSApplication.shared
        let delegate = AppDelegate()
        application.setActivationPolicy(.regular)
        application.delegate = delegate
        withExtendedLifetime(delegate) { application.run() }
    }
}

@MainActor
func copyToClipboard(_ value: String) {
    NSPasteboard.general.clearContents()
    NSPasteboard.general.setString(value, forType: .string)
}

enum AppSection: String, CaseIterable, Identifiable {
    case notifications = "Notifications"
    case transfers = "Transfers"
    case appWindows = "App Windows"
    case battery = "Battery"
    case pairing = "Pairing"
    case settings = "Settings"

    var id: Self { self }
    var icon: String {
        switch self {
        case .notifications: return "bell"
        case .transfers: return "arrow.left.arrow.right"
        case .appWindows: return "macwindow.on.rectangle"
        case .battery: return "battery.100percent"
        case .pairing: return "qrcode"
        case .settings: return "gearshape"
        }
    }
}

enum TransferAction {
    case file, link
}

@MainActor
@Observable
final class AppContext {
    let relay = RelaySupervisor()
    let store: LithusStore
    let notifications: NativeNotificationManager
    var section: AppSection = .notifications
    var notificationFilter: NotificationFilter = .all
    var transferAction: TransferAction?
    var focusNotificationSearch = false
    let replyDrafts = ReplyDrafts()
    var notice: String?
    var error: String?
    private(set) var savingSettings = false
    @ObservationIgnored var showWindow: (() -> Void)?

    init() {
        let store = LithusStore(relay: RelayClient(port: relay.port))
        self.store = store
        notifications = NativeNotificationManager(store: store)
    }

    func perform(_ message: String? = nil, action: @escaping @MainActor () async throws -> Void) {
        Task {
            do {
                try await action()
                if let message { notice = message }
            } catch is CancellationError {
            } catch {
                self.error = error.localizedDescription
            }
        }
    }

    func openDashboard() {
        NSWorkspace.shared.open(relay.dashboardURL)
    }

    func openLogs() {
        if !NSWorkspace.shared.open(relay.logURL) {
            error = "No Lithus log was found at \(relay.logURL.path)."
        }
    }

    func setSetting<Value>(_ keyPath: WritableKeyPath<Settings, Value>, to value: Value) {
        updateSettings { $0[keyPath: keyPath] = value }
    }

    func setMuted(_ packageName: String, to muted: Bool) {
        updateSettings {
            $0.mutedApps.removeAll { $0 == packageName }
            if muted { $0.mutedApps.append(packageName) }
        }
    }

    private func updateSettings(_ change: (inout Settings) -> Void) {
        guard !savingSettings, var settings = store.settings else { return }
        change(&settings)
        savingSettings = true
        perform {
            defer { self.savingSettings = false }
            try await self.store.updateSettings(settings)
        }
    }
}

@MainActor
@Observable
final class ReplyDrafts {
    private var textByID: [String: String] = [:]
    private var inFlight: Set<String> = []

    subscript(id: String) -> String {
        get { textByID[id, default: ""] }
        set { textByID[id] = newValue.isEmpty ? nil : newValue }
    }

    func canSend(_ id: String) -> Bool {
        !isSending(id) && !self[id].trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    func isSending(_ id: String) -> Bool { inFlight.contains(id) }

    func send(_ id: String, using submit: (String) async throws -> Void) async throws {
        guard canSend(id) else { return }
        let text = self[id]
        inFlight.insert(id)
        defer { inFlight.remove(id) }
        try await submit(text)
        if self[id] == text { self[id] = "" }
    }
}
