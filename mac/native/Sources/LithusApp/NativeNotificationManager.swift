import AppKit
import LithusCore
import Observation
import UserNotifications

@MainActor
@Observable
final class NativeNotificationManager: NSObject, UNUserNotificationCenterDelegate {
    private(set) var authorizationStatus: UNAuthorizationStatus = .notDetermined
    var isAvailable: Bool { center != nil }
    @ObservationIgnored var onOpen: (() -> Void)?
    @ObservationIgnored var onError: ((String) -> Void)?
    @ObservationIgnored private var recentBanners = RecentNotificationBanners()
    @ObservationIgnored private var actionBanners = ActionNotificationBanners()
    @ObservationIgnored private var packageWork: [String: (id: UUID, task: Task<Void, Never>)] = [:]
    private let store: LithusStore
    private let center: UNUserNotificationCenter?

    init(store: LithusStore) {
        self.store = store
        if Bundle.main.bundleURL.pathExtension == "app", Bundle.main.bundleIdentifier != nil {
            center = UNUserNotificationCenter.current()
        } else {
            center = nil
        }
        super.init()
        center?.delegate = self
        let copy = UNNotificationAction(identifier: "COPY_OTP", title: "Copy Code")
        let reply = UNTextInputNotificationAction(identifier: "REPLY", title: "Reply", options: [],
                                                  textInputButtonTitle: "Send", textInputPlaceholder: "Write a reply…")
        let decline = UNNotificationAction(identifier: "DECLINE_CALL", title: "Decline Call", options: .destructive)
        center?.setNotificationCategories([
            UNNotificationCategory(identifier: "LITHUS_OTP", actions: [copy], intentIdentifiers: []),
            UNNotificationCategory(identifier: "LITHUS_MESSAGE", actions: [reply], intentIdentifiers: []),
            UNNotificationCategory(identifier: "LITHUS_CALL", actions: [decline], intentIdentifiers: []),
        ])
    }

    func refreshAuthorization() async {
        guard let center else { return }
        authorizationStatus = await center.notificationSettings().authorizationStatus
    }

    func requestAuthorization() async throws {
        guard let center else { return }
        _ = try await center.requestAuthorization(options: [.alert, .sound, .badge])
        await refreshAuthorization()
    }

    func openSystemSettings() {
        if let url = URL(string: "x-apple.systempreferences:com.apple.preference.notifications") {
            NSWorkspace.shared.open(url)
        }
    }

    private func authorizedCenter() async -> UNUserNotificationCenter? {
        guard let center else { return nil }
        await refreshAuthorization()
        return [.authorized, .provisional].contains(authorizationStatus) ? center : nil
    }

    func deliverTransfer(_ item: ReceivedItem, soundEnabled: Bool) async {
        guard let center = await authorizedCenter() else { return }
        let content = UNMutableNotificationContent()
        content.title = item.title
        content.body = item.text
        content.sound = soundEnabled ? .default : nil
        await post(content, id: item.id.uuidString, to: center)
    }

    func deliver(_ entry: FeedEntry, soundEnabled: Bool) {
        guard center != nil, !entry.muted else { return }
        actionBanners.track(entry)
        enqueue(for: entry.packageName) { manager in
            if let posted = await manager.postEntry(entry, soundEnabled: soundEnabled, requiresIcon: false) {
                manager.recentBanners.record(entry, iconVersion: posted.iconVersion)
            } else {
                manager.actionBanners.untrack(entry.id)
            }
        }
    }

    func closeAction(_ id: String) {
        let requestIDs = actionBanners.close(id)
        guard let center, !requestIDs.isEmpty else { return }
        recentBanners.remove(requestIDs)
        remove(Array(requestIDs), from: center)
    }

    private func remove(_ requestIDs: [String], from center: UNUserNotificationCenter) {
        center.removePendingNotificationRequests(withIdentifiers: requestIDs)
        center.removeDeliveredNotifications(withIdentifiers: requestIDs)
    }

    func refreshIcon(for packageName: String) {
        enqueue(for: packageName) { manager in
            let version = manager.store.iconCache.version(for: packageName)
            guard let entry = manager.recentBanners.entryNeedingIcon(for: packageName, version: version),
                  let posted = await manager.postEntry(entry, soundEnabled: false, requiresIcon: true) else { return }
            manager.recentBanners.updateIconVersion(posted.iconVersion, for: entry)
        }
    }

    private func enqueue(for packageName: String, _ work: @escaping @MainActor (NativeNotificationManager) async -> Void) {
        let previous = packageWork[packageName]?.task
        let id = UUID()
        let task = Task { [weak self] in
            await previous?.value
            guard let self else { return }
            await work(self)
            if packageWork[packageName]?.id == id { packageWork[packageName] = nil }
        }
        packageWork[packageName] = (id, task)
    }

    private struct PostedEntry {
        let iconVersion: UInt64?
    }

    private func postEntry(_ entry: FeedEntry, soundEnabled: Bool, requiresIcon: Bool) async -> PostedEntry? {
        guard let center = await authorizedCenter(), actionBanners.canPost(entry) else { return nil }

        let content = UNMutableNotificationContent()
        content.title = entry.appName
        content.subtitle = entry.title
        content.body = entry.text
        if entry.title.isEmpty && entry.text.isEmpty { content.body = "New notification" }
        content.sound = soundEnabled ? .default : nil
        var info = ["packageName": entry.packageName]
        info["otpCode"] = entry.otpCode
        info["replyId"] = entry.replyId
        info["callId"] = entry.callId
        content.userInfo = info
        if entry.callId != nil {
            content.categoryIdentifier = "LITHUS_CALL"
        } else if entry.otpCode != nil {
            content.categoryIdentifier = "LITHUS_OTP"
        } else if entry.replyId != nil {
            content.categoryIdentifier = "LITHUS_MESSAGE"
        }

        let tempURL = FileManager.default.temporaryDirectory
            .appendingPathComponent("lithus-notif-\(UUID().uuidString).png")
        defer { try? FileManager.default.removeItem(at: tempURL) }
        let iconVersion = store.iconCache.version(for: entry.packageName)
        if let icon = try? await store.iconCache.icon(for: entry.packageName, appName: entry.appName) {
            do {
                try FileManager.default.copyItem(at: icon.pngURL, to: tempURL)
                content.attachments = [try UNNotificationAttachment(identifier: "app-icon", url: tempURL, options: nil)]
            } catch {}
        }

        let attached = !content.attachments.isEmpty
        guard attached || !requiresIcon, actionBanners.canPost(entry),
              await post(content, id: entry.id, to: center) else { return nil }
        guard actionBanners.canPost(entry) else {
            remove([entry.id], from: center)
            return nil
        }
        return PostedEntry(iconVersion: attached ? iconVersion : nil)
    }

    @discardableResult
    private func post(_ content: UNNotificationContent, id: String, to center: UNUserNotificationCenter) async -> Bool {
        do {
            try await center.add(UNNotificationRequest(identifier: id, content: content, trigger: nil))
            return true
        } catch {
            onError?("Could not deliver the macOS notification: \(error.localizedDescription)")
            return false
        }
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter,
                                            willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        notification.request.content.sound == nil ? [.banner, .list] : [.banner, .list, .sound]
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter,
                                            didReceive response: UNNotificationResponse) async {
        let info = response.notification.request.content.userInfo
        await handle(action: response.actionIdentifier, otp: info["otpCode"] as? String,
                     replyID: info["replyId"] as? String, text: (response as? UNTextInputNotificationResponse)?.userText,
                     callID: info["callId"] as? String)
    }

    private func handle(action: String, otp: String?, replyID: String?, text: String?, callID: String?) async {
        do {
            switch action {
            case "COPY_OTP":
                if let otp { copyToClipboard(otp) }
            case "REPLY":
                if let replyID, let text, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    try await store.reply(id: replyID, text: text)
                }
            case "DECLINE_CALL":
                if let callID { try await store.decline(id: callID) }
            case UNNotificationDefaultActionIdentifier:
                onOpen?()
            default:
                break
            }
        } catch {
            onOpen?()
            onError?(error.localizedDescription)
        }
    }
}

struct RecentNotificationBanners {
    private struct Banner {
        let entry: FeedEntry
        let expiry: ContinuousClock.Instant
        var iconVersion: UInt64?
    }

    private var latest: [String: Banner] = [:]

    mutating func record(_ entry: FeedEntry, iconVersion: UInt64?, now: ContinuousClock.Instant = .now) {
        latest = latest.filter { $0.value.expiry > now }
        latest[entry.packageName] = Banner(entry: entry, expiry: now.advanced(by: .seconds(30)), iconVersion: iconVersion)
    }

    func entryNeedingIcon(for packageName: String, version: UInt64, now: ContinuousClock.Instant = .now) -> FeedEntry? {
        guard let banner = latest[packageName], banner.expiry > now, banner.iconVersion != version else { return nil }
        return banner.entry
    }

    mutating func updateIconVersion(_ version: UInt64?, for entry: FeedEntry) {
        guard latest[entry.packageName]?.entry.id == entry.id else { return }
        latest[entry.packageName]?.iconVersion = version
    }

    mutating func remove(_ requestIDs: Set<String>) {
        latest = latest.filter { !requestIDs.contains($0.value.entry.id) }
    }
}

struct ActionNotificationBanners {
    private var actionByRequest: [String: String] = [:]

    mutating func track(_ entry: FeedEntry) {
        actionByRequest[entry.id] = actionID(for: entry)
    }

    func canPost(_ entry: FeedEntry) -> Bool {
        guard let id = actionID(for: entry) else { return true }
        return actionByRequest[entry.id] == id
    }

    mutating func untrack(_ requestID: String) {
        actionByRequest[requestID] = nil
    }

    mutating func close(_ actionID: String) -> Set<String> {
        let requestIDs = Set(actionByRequest.filter { $0.value == actionID }.keys)
        for id in requestIDs { untrack(id) }
        return requestIDs
    }

    private func actionID(for entry: FeedEntry) -> String? {
        entry.callId ?? (entry.otpCode == nil ? entry.replyId : nil)
    }
}
