import CoreImage
import LithusCore
import SwiftUI
import UserNotifications
import XCTest
@testable import LithusApp

final class LithusAppTests: XCTestCase {
    func testConnectedPhoneLabelsDistinguishSingleAndBroadcastTransfers() throws {
        let devices = try JSONDecoder().decode([ConnectedDevice].self, from: Data("""
        [{"id":"1","name":"Pixel 9"},{"id":"2","name":"Pixel 8"},{"id":"3","name":"Pixel 7"}]
        """.utf8))

        let none = ConnectedPhoneLabels(devices: [])
        XCTAssertEqual(none.name, "No phone connected")
        XCTAssertNil(none.additional)
        XCTAssertEqual(none.sendTitle, "Send to phone")

        let single = ConnectedPhoneLabels(devices: Array(devices.prefix(1)))
        XCTAssertEqual(single.name, "Pixel 9")
        XCTAssertNil(single.additional)
        XCTAssertEqual(single.sendTitle, "Send to phone")

        let multiple = ConnectedPhoneLabels(devices: devices)
        XCTAssertEqual(multiple.name, "Pixel 9")
        XCTAssertEqual(multiple.additional, "+2")
        XCTAssertEqual(multiple.sendTitle, "Send to 3 phones")
    }

    func testIconRefreshUsesOnlyLatestRecentBannerWithAnOutdatedIcon() throws {
        let first = try bannerEntry("first")
        let latest = try bannerEntry("latest")
        let start = ContinuousClock.now
        var banners = RecentNotificationBanners()
        XCTAssertNil(banners.entryNeedingIcon(for: "sample.app", version: 1, now: start))
        banners.record(first, iconVersion: 0, now: start)
        banners.record(latest, iconVersion: nil, now: start)
        XCTAssertEqual(banners.entryNeedingIcon(for: "sample.app", version: 1, now: start)?.id, "latest")
        banners.updateIconVersion(1, for: first)
        XCTAssertEqual(banners.entryNeedingIcon(for: "sample.app", version: 1, now: start)?.id, "latest")
        banners.updateIconVersion(1, for: latest)
        XCTAssertNil(banners.entryNeedingIcon(for: "sample.app", version: 1, now: start))
        XCTAssertNil(banners.entryNeedingIcon(for: "sample.app", version: 2, now: start.advanced(by: .seconds(31))))
    }

    func testClosingActionInvalidatesEveryMatchingBannerAndPreventsReposting() throws {
        let first = try bannerEntry("first")
        let second = try bannerEntry("second")
        let otp = try bannerEntry("otp", otp: true)
        var call = try bannerEntry("call")
        call.callId = "incoming"
        call.replyId = "call-reply"
        var plain = try bannerEntry("plain")
        plain.replyId = nil
        var banners = ActionNotificationBanners()
        banners.track(first)
        banners.track(second)
        banners.track(otp)
        banners.track(call)
        banners.track(plain)
        XCTAssertTrue(banners.canPost(first))
        XCTAssertTrue(banners.canPost(otp))
        XCTAssertEqual(banners.close("unknown"), [])
        XCTAssertEqual(banners.close("call-reply"), [])
        XCTAssertTrue(banners.canPost(call))
        XCTAssertEqual(banners.close("incoming"), ["call"])
        XCTAssertFalse(banners.canPost(call))
        XCTAssertEqual(banners.close("reply"), ["first", "second"])
        XCTAssertFalse(banners.canPost(first))
        XCTAssertFalse(banners.canPost(second))
        XCTAssertTrue(banners.canPost(otp))
        XCTAssertTrue(banners.canPost(plain))
    }

    private func bannerEntry(_ id: String, otp: Bool = false) throws -> FeedEntry {
        try JSONDecoder().decode(FeedEntry.self, from: Data("""
        {"id":"\(id)","appName":"App","packageName":"sample.app","title":"Message","text":"Hi","timestamp":1,
        "category":"\(otp ? "otp" : "message")","muted":false,"iconUrl":"/api/icons/sample.app","replyId":"reply",
        "otpCode":\(otp ? "\"123456\"" : "null")}
        """.utf8))
    }

    func testFinderDropAcceptsFileURLFormsAndRejectsInvalidItems() throws {
        let file = URL(fileURLWithPath: "/example/report.txt")
        XCTAssertEqual(try TransfersView.droppedFileURL(file as NSURL, error: nil), file)
        XCTAssertEqual(try TransfersView.droppedFileURL(file.dataRepresentation as NSData, error: nil), file)
        XCTAssertThrowsError(try TransfersView.droppedFileURL(nil, error: nil))
        XCTAssertThrowsError(try TransfersView.droppedFileURL(URL(string: "https://example.invalid")! as NSURL, error: nil))
        XCTAssertThrowsError(try TransfersView.droppedFileURL(file as NSURL, error: URLError(.cancelled)))
    }

    @MainActor
    func testMenuBarPreviewRedactsOTPsAndPreservesOtherPreviews() {
        XCTAssertEqual(MenuBarPopoverView.preview(title: "Code: 123456", text: "Use 123456", otpCode: "123456"),
                       "One-time code received")
        XCTAssertEqual(MenuBarPopoverView.preview(title: "Hello", text: "World", otpCode: nil), "Hello")
        XCTAssertEqual(MenuBarPopoverView.preview(title: "", text: "World", otpCode: nil), "World")
        XCTAssertEqual(MenuBarPopoverView.preview(title: "", text: "", otpCode: nil), "New notification")
    }

    @MainActor
    func testExternalRelayUsesConfiguredLoopbackPort() async throws {
        let relay = RelaySupervisor(environment: ["DASHBOARD_PORT": "9876", "LITHUS_EXTERNAL_RELAY": "1"])
        try relay.start()
        defer { relay.stop() }
        XCTAssertEqual(relay.dashboardURL.absoluteString, "http://127.0.0.1:9876")
        XCTAssertEqual(relay.port, 9876)
    }

    @MainActor
    func testMissingAndInvalidRelayPortsUseDefault() async {
        for environment in [[:], ["DASHBOARD_PORT": "not-a-port"], ["DASHBOARD_PORT": "65536"]] {
            XCTAssertEqual(RelaySupervisor(environment: environment).port, 8766)
        }
    }

    @MainActor
    func testNotificationsAreUnavailableWithoutAnAppBundle() async throws {
        let manager = NativeNotificationManager(store: LithusStore())
        XCTAssertFalse(manager.isAvailable)
        try await manager.requestAuthorization()
        XCTAssertEqual(manager.authorizationStatus, .notDetermined)
    }

    func testPairingQRCodeRoundTripsURI() throws {
        let uri = "lithus://192.0.2.1:8765?key=fixture&pin=fixture"
        let image = try XCTUnwrap(PairingQRCode.image(for: uri))
        XCTAssertEqual(image.width, image.height)
        XCTAssertLessThanOrEqual(image.width, 224)
        let detector = try XCTUnwrap(CIDetector(ofType: CIDetectorTypeQRCode, context: nil,
                                                options: [CIDetectorAccuracy: CIDetectorAccuracyHigh]))
        let features = detector.features(in: CIImage(cgImage: image))
        XCTAssertEqual((features.first as? CIQRCodeFeature)?.messageString, uri)
    }

    func testEmptyPairingURIHasNoImage() {
        XCTAssertNil(PairingQRCode.image(for: ""))
    }

    @MainActor
    func testReplyDraftsAreIndependentAndClearAfterSuccessfulSend() async throws {
        let drafts = ReplyDrafts()
        drafts["first"] = "Hello"
        drafts["second"] = "Goodbye"
        try await drafts.send("first") { text in
            XCTAssertEqual(text, "Hello")
            XCTAssertFalse(drafts.canSend("first"))
        }
        XCTAssertEqual(drafts["first"], "")
        XCTAssertEqual(drafts["second"], "Goodbye")
    }

    @MainActor
    func testEmptyReplyIsNotSentAndFailedReplyPreservesDraft() async throws {
        let drafts = ReplyDrafts()
        drafts["entry"] = " "
        try await drafts.send("entry") { _ in XCTFail("Whitespace must not be sent") }
        drafts["entry"] = "Try again"
        do {
            try await drafts.send("entry") { _ in throw URLError(.notConnectedToInternet) }
            XCTFail("Expected a send failure")
        } catch {
            XCTAssertEqual(error as? URLError, URLError(.notConnectedToInternet))
        }
        XCTAssertEqual(drafts["entry"], "Try again")
        XCTAssertTrue(drafts.canSend("entry"))
    }

    @MainActor
    func testReplyEditedDuringSendIsNotCleared() async throws {
        let drafts = ReplyDrafts()
        drafts["entry"] = "First"
        try await drafts.send("entry") { _ in drafts["entry"] = "Next" }
        XCTAssertEqual(drafts["entry"], "Next")
    }

    func testLithusMarkMatchesBridgeAndSignalSilhouette() {
        let shape = LithusMarkShape().path(in: CGRect(x: 0, y: 0, width: 64, height: 64))
        XCTAssertEqual(shape.boundingRect.minX, 12, accuracy: 0.001)
        XCTAssertEqual(shape.boundingRect.maxX, 52, accuracy: 0.001)
        XCTAssertEqual(shape.boundingRect.minY, 13, accuracy: 0.001)
        XCTAssertEqual(shape.boundingRect.maxY, 48, accuracy: 0.001)
        XCTAssertTrue(shape.contains(CGPoint(x: 16, y: 27)))
        XCTAssertTrue(shape.contains(CGPoint(x: 40, y: 43)))
        XCTAssertTrue(shape.contains(CGPoint(x: 45, y: 17)))
        XCTAssertFalse(shape.contains(CGPoint(x: 22, y: 30)))
        XCTAssertFalse(shape.contains(CGPoint(x: 45, y: 29)))
        let menuMark = LithusMarkImage.template()
        XCTAssertEqual(menuMark.size, CGSize(width: 16, height: 16))
        XCTAssertTrue(menuMark.isTemplate)
    }
}
