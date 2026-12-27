import Foundation
import Observation

@MainActor
@Observable
public final class LithusStore {
    public private(set) var status: RelayStatus?
    public private(set) var connectedDevices: [ConnectedDevice] = []
    public private(set) var notifications: [FeedEntry] = []
    public private(set) var receivedItems: [ReceivedItem] = []
    public private(set) var appSharingStatus: AppSharingStatus?
    public private(set) var batteryStatus: BatteryStatusResponse?
    public private(set) var appWindows: [AppWindow] = []
    public private(set) var apps: [AndroidApp] = []
    public private(set) var isConnected = false
    public private(set) var connectionError: String?

    public var settings: Settings? { status?.settings }
    public let iconCache: IconCache
    @ObservationIgnored public var onNewUnmutedNotification: ((FeedEntry) -> Void)?
    @ObservationIgnored public var onReceivedTransfer: ((ReceivedItem) -> Void)?
    @ObservationIgnored public var onIconUpdated: ((String) -> Void)?
    @ObservationIgnored public var onActionClosed: ((String) -> Void)?

    private static let feedLimit = 200
    private let relay: RelayClient
    @ObservationIgnored private var listener: Task<Void, Never>?
    @ObservationIgnored private var appListRequest: UUID?
    @ObservationIgnored private var statusRevision = 0
    @ObservationIgnored private var feedRevision = 0
    @ObservationIgnored private var windowsRevision = 0

    public init(relay: RelayClient = RelayClient()) {
        self.relay = relay
        iconCache = IconCache(relay: relay)
    }

    deinit {
        listener?.cancel()
    }

    public func start() {
        guard listener == nil else { return }
        listener = Task { [weak self, relay] in
            for await event in relay.events(onConnectionChange: { [weak self] connected in
                await self?.connectionChanged(connected)
            }) {
                guard !Task.isCancelled else { break }
                self?.apply(event)
            }
        }
    }

    public func stop() {
        listener?.cancel()
        listener = nil
        isConnected = false
    }

    public func apply(_ event: DashboardEvent) {
        switch event {
        case let .notification(entry):
            insert(entry)
            if !entry.muted { onNewUnmutedNotification?(entry) }
        case let .devices(devices):
            statusRevision += 1
            connectedDevices = devices
            status?.connectedDevices = devices
        case let .status(status):
            setStatus(status)
        case .cleared:
            feedRevision += 1
            notifications.removeAll()
        case let .closed(id):
            feedRevision += 1
            for index in notifications.indices {
                if notifications[index].replyId == id { notifications[index].replyId = nil }
                if notifications[index].callId == id { notifications[index].callId = nil }
            }
            onActionClosed?(id)
        case let .appIcon(packageName):
            iconCache.invalidate(packageName: packageName)
            onIconUpdated?(packageName)
        case let .appWindows(windows):
            setWindows(windows)
        case let .received(item):
            receivedItems.insert(item, at: 0)
            if receivedItems.count > Self.feedLimit { receivedItems.removeLast() }
            onReceivedTransfer?(item)
        }
    }

    public func updateSettings(_ settings: Settings) async throws {
        let revision = statusRevision
        let updated = try await relay.updateSettings(settings)
        if revision == statusRevision { status?.settings = updated }
    }

    public func regenerateKey() async throws {
        let revision = statusRevision
        let regenerated = try await relay.regenerateKey()
        if revision == statusRevision { setStatus(regenerated) }
    }

    public func clearNotifications() async throws {
        let revision = feedRevision
        try await relay.clearNotifications()
        if revision == feedRevision { apply(.cleared) }
    }

    public func sendTest(type: RelayClient.TestType) async throws {
        let revision = feedRevision
        let entry = try await relay.sendTest(type: type)
        if revision == feedRevision { insert(entry) }
    }

    public func reply(id: String, text: String) async throws {
        try await relay.reply(id: id, text: text)
    }

    public func decline(id: String) async throws {
        try await relay.decline(id: id)
        if !isConnected { apply(.closed(id: id)) }
    }

    public func sendLink(url: String) async throws {
        try await relay.sendLink(url: url)
    }

    public func sendClipboard() async throws {
        try await relay.sendClipboard()
    }

    public func sendFile(url: URL) async throws {
        let hasScopedAccess = url.startAccessingSecurityScopedResource()
        defer { if hasScopedAccess { url.stopAccessingSecurityScopedResource() } }
        try await relay.sendFile(url: url)
    }

    public func refreshAppSharing() async throws {
        let revision = windowsRevision
        var updated = try await relay.getAppSharingStatus()
        if revision == windowsRevision {
            setWindows(updated.windows)
        } else {
            updated.windows = appWindows
        }
        appSharingStatus = updated
    }

    public func refreshBatteryStatus() async throws {
        batteryStatus = try await relay.getBatteryStatus()
    }

    public func startBatteryMeasurement(serial: String) async throws {
        let session = try await relay.startBatteryMeasurement(serial: serial)
        batteryStatus?.session = session
        batteryStatus?.lastResult = nil
    }

    public func measureBattery(serial: String?) async throws {
        let (session, result) = try await relay.measureBattery(serial: serial)
        batteryStatus?.session = session
        batteryStatus?.lastResult = result
    }

    public func cancelBatteryMeasurement() async throws {
        let result = try await relay.cancelBatteryMeasurement()
        batteryStatus?.session = nil
        batteryStatus?.lastResult = result
    }

    public func loadApps(serial: String?) async throws {
        let request = UUID()
        appListRequest = request
        apps.removeAll()
        guard let serial else { return }
        do {
            let updated = try await relay.listApps(serial: serial)
            if appListRequest == request { apps = updated }
        } catch {
            if appListRequest == request { throw error }
        }
    }

    @discardableResult
    public func pairWireless(hostPort: String, code: String) async throws -> String {
        try await relay.pairWireless(hostPort: hostPort, code: code)
    }

    @discardableResult
    public func connectWireless(hostPort: String) async throws -> String {
        try await relay.connectWireless(hostPort: hostPort)
    }

    public func openAppWindow(serial: String, packageName: String? = nil, appName: String? = nil,
                              displaySize: String? = nil) async throws {
        let revision = windowsRevision
        let window = try await relay.openAppWindow(serial: serial, packageName: packageName,
                                                   appName: appName, displaySize: displaySize)
        if revision == windowsRevision { setWindows(appWindows + [window]) }
    }

    public func closeAppWindow(id: String) async throws {
        let revision = windowsRevision
        try await relay.closeAppWindow(id: id)
        if revision == windowsRevision { setWindows(appWindows.filter { $0.id != id }) }
    }

    private func connectionChanged(_ connected: Bool) async {
        guard !Task.isCancelled else { return }
        isConnected = connected
        guard connected else { return }
        connectionError = nil
        let currentStatus = statusRevision
        let currentFeed = feedRevision
        do {
            async let status = relay.getStatus()
            async let notifications = relay.getNotifications()
            let (loadedStatus, loadedFeed) = try await (status, notifications)
            try Task.checkCancellation()
            if statusRevision == currentStatus { setStatus(loadedStatus) }
            if feedRevision == currentFeed { self.notifications = loadedFeed }
        } catch {
            if !Task.isCancelled { connectionError = error.localizedDescription }
        }
    }

    private func setStatus(_ status: RelayStatus) {
        statusRevision += 1
        self.status = status
        connectedDevices = status.connectedDevices
    }

    private func setWindows(_ windows: [AppWindow]) {
        windowsRevision += 1
        appWindows = windows
        appSharingStatus?.windows = windows
    }

    private func insert(_ entry: FeedEntry) {
        feedRevision += 1
        notifications.removeAll { $0.id == entry.id }
        notifications.insert(entry, at: 0)
        if notifications.count > Self.feedLimit { notifications.removeLast() }
    }
}
