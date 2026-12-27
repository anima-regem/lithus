import Foundation
import XCTest
@testable import LithusCore

let sampleNotification = """
{"id":"n1","appName":"Phone","packageName":"com.android.phone","title":"Incoming call",
"text":"Bob","timestamp":1720000000000,"category":"incoming_call","muted":false,
"iconUrl":"/api/icons/com.android.phone","callId":"c1"}
"""
let sampleStatus = """
{"name":"Lithus","version":"0.1.0","lanIp":"192.0.2.1","port":8765,"dashboardPort":8766,
"pairingUri":"lithus://example","key":"fixture","pin":"fixture","qrSvg":"<svg/>",
"connectedDevices":[{"id":"d1","name":"Pixel"}],
"settings":{"autoCopyOtp":true,"soundEnabled":false,"autoSendClipboard":true,"mutedApps":["sample.muted"]}}
"""
let sampleWindow = """
{"id":"w1","serial":"adb-example","appName":"Phone screen","startedAt":1720000000000,"pid":4}
"""

final class DashboardEventTests: XCTestCase {
    func testNotification() throws {
        guard case let .notification(entry) = try decode("""
        {"type":"notification","payload":\(sampleNotification)}
        """) else { return XCTFail("Expected a notification") }
        XCTAssertEqual(entry.id, "n1")
        XCTAssertEqual(entry.category, .incomingCall)
        XCTAssertEqual(entry.timestamp, 1720000000000)
        XCTAssertEqual(entry.callId, "c1")
        XCTAssertNil(entry.replyId)
        XCTAssertNil(entry.otpCode)
        XCTAssertFalse(entry.muted)
    }

    func testDevicesAndStatus() throws {
        guard case let .devices(devices) = try decode("""
        {"type":"devices","payload":[{"id":"d1","name":"Pixel"}]}
        """), case let .status(status) = try decode("""
        {"type":"status","payload":\(sampleStatus)}
        """) else { return XCTFail("Expected devices and status") }
        XCTAssertEqual(devices, status.connectedDevices)
        XCTAssertEqual(devices.first?.name, "Pixel")
        XCTAssertEqual(status.dashboardPort, 8766)
        XCTAssertEqual(status.settings.mutedApps, ["sample.muted"])
        XCTAssertFalse(status.settings.soundEnabled)

        guard case let .devices(empty) = try decode(#"{"type":"devices","payload":[]}"#)
        else { return XCTFail("Expected empty devices") }
        XCTAssertTrue(empty.isEmpty)
    }

    func testFeedActions() throws {
        guard case .cleared = try decode(#"{"type":"cleared"}"#),
              case let .closed(id) = try decode(#"{"type":"closed","id":"r1"}"#)
        else { return XCTFail("Expected cleared and closed") }
        XCTAssertEqual(id, "r1")
    }

    func testIconAndWindows() throws {
        guard case let .appIcon(packageName) = try decode(#"{"type":"app_icon","packageName":"sample.app"}"#),
              case let .appWindows(windows) = try decode("""
              {"type":"app_windows","payload":[\(sampleWindow)]}
              """) else { return XCTFail("Expected icon and windows") }
        XCTAssertEqual(packageName, "sample.app")
        XCTAssertEqual(windows.first?.id, "w1")
        XCTAssertEqual(windows.first?.pid, 4)
        XCTAssertNil(windows.first?.packageName)
    }

    func testReceivedItemAddsLocalIdentity() throws {
        let json = #"{"type":"received","payload":{"title":"Clipboard","text":"Hello"}}"#
        guard case let .received(first) = try decode(json), case let .received(second) = try decode(json)
        else { return XCTFail("Expected two received items") }
        XCTAssertEqual(first.title, "Clipboard")
        XCTAssertEqual(first.text, "Hello")
        XCTAssertNotEqual(first.id, second.id)
        XCTAssertLessThanOrEqual(first.timestamp, second.timestamp)
    }

    func testRejectsUnknownTypeAndMissingRequiredField() {
        XCTAssertThrowsError(try decode(#"{"type":"future_event"}"#))
        XCTAssertThrowsError(try decode(#"{"type":"closed"}"#))
    }

    private func decode(_ json: String) throws -> DashboardEvent {
        try JSONDecoder().decode(DashboardEvent.self, from: Data(json.utf8))
    }
}
