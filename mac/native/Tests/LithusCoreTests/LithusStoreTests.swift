import Foundation
import XCTest
@testable import LithusCore

final class LithusStoreTests: XCTestCase {
    @MainActor
    func testFeedUpdatesAndOnlyUnmutedNotificationsInvokeCallback() async throws {
        let store = LithusStore()
        var banners: [String] = []
        store.onNewUnmutedNotification = { banners.append($0.id) }
        let call = try JSONDecoder().decode(FeedEntry.self, from: Data(sampleNotification.utf8))
        let muted = FeedEntry(id: "n2", appName: "Messages", packageName: "sample.muted", title: "Hello",
                              text: "", timestamp: 1720000000001, category: .message, muted: true,
                              iconUrl: "/api/icons/sample.muted", otpCode: nil, replyId: "r1", callId: nil)

        store.apply(.closed(id: "not-in-feed"))
        store.apply(.notification(call))
        store.apply(.notification(muted))
        XCTAssertEqual(store.notifications.map(\.id), ["n2", "n1"])
        XCTAssertEqual(banners, ["n1"])

        var closed: [String] = []
        store.onActionClosed = { closed.append($0) }
        store.apply(.closed(id: "r1"))
        XCTAssertNil(store.notifications.first?.replyId)
        XCTAssertEqual(store.notifications.last?.callId, "c1")
        store.apply(.closed(id: "c1"))
        XCTAssertNil(store.notifications.last?.callId)
        XCTAssertEqual(closed, ["r1", "c1"])
        store.apply(.cleared)
        XCTAssertTrue(store.notifications.isEmpty)
    }

    @MainActor
    func testStatusDevicesWindowsAndReceivedStayInSync() async throws {
        let store = LithusStore()
        let status = try JSONDecoder().decode(RelayStatus.self, from: Data(sampleStatus.utf8))
        let window = try JSONDecoder().decode(AppWindow.self, from: Data(sampleWindow.utf8))
        XCTAssertNil(store.settings)
        store.apply(.status(status))
        XCTAssertEqual(store.connectedDevices, status.connectedDevices)
        XCTAssertEqual(store.settings, status.settings)
        store.apply(.devices([]))
        XCTAssertEqual(store.connectedDevices, [])
        XCTAssertEqual(store.status?.connectedDevices, [])

        store.apply(.appWindows([window]))
        XCTAssertEqual(store.appWindows, [window])
        store.apply(.appWindows([]))
        XCTAssertTrue(store.appWindows.isEmpty)

        let item = ReceivedItem(title: "Clipboard", text: "Hello")
        var received: [ReceivedItem] = []
        store.onReceivedTransfer = { received.append($0) }
        store.apply(.received(item))
        XCTAssertEqual(store.receivedItems, [item])
        XCTAssertEqual(received, [item])
        var versionAtUpdate: UInt64?
        store.onIconUpdated = { packageName in versionAtUpdate = store.iconCache.version(for: packageName) }
        store.apply(.appIcon(packageName: "sample.app"))
        XCTAssertEqual(store.iconCache.version(for: "sample.app"), 1)
        XCTAssertEqual(versionAtUpdate, 1)
        store.onIconUpdated = nil
    }

    @MainActor
    func testFailedActionDoesNotChangeStoreState() async {
        let store = LithusStore(relay: mockRelay())
        do {
            try await store.sendClipboard()
            XCTFail("Expected the relay failure")
        } catch {
            XCTAssertEqual(error as? RelayClient.Failure, .http(status: 409, message: "No phone is connected"))
        }
        XCTAssertTrue(store.notifications.isEmpty)
        XCTAssertTrue(store.receivedItems.isEmpty)
    }
}
