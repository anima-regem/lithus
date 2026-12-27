import Foundation
import XCTest
@testable import LithusCore

final class RelayClientTests: XCTestCase {
    func testLoopbackRequestsDecodeResponsesAndEncodeQueryValues() async throws {
        let relay = mockRelay()
        let status = try await relay.getStatus()
        XCTAssertEqual(status.port, 8765)
        let empty = try await relay.getNotifications()
        XCTAssertTrue(empty.isEmpty)
        let paired = try await relay.pairWireless(hostPort: "192.0.2.1:5555", code: "012345")
        XCTAssertEqual(paired, "Paired")
        let icon = try await relay.fetchIcon(packageName: "sample/app+name", appName: "A+B & C")
        XCTAssertEqual(icon.mimeType, "image/png")
    }

    func testRelayHTTPFailurePreservesMessage() async throws {
        let relay = mockRelay()
        do {
            try await relay.sendClipboard()
            XCTFail("Expected a relay error")
        } catch {
            XCTAssertEqual(error as? RelayClient.Failure, .http(status: 409, message: "No phone is connected"))
        }
    }
}

func mockRelay() -> RelayClient {
    let config = URLSessionConfiguration.ephemeral
    config.protocolClasses = [MockRelayProtocol.self]
    return RelayClient(session: URLSession(configuration: config))
}

let samplePNG = Data(base64Encoded: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aDfcAAAAASUVORK5CYII=")!
let sampleIconSVG = ##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="white"><rect width="24" height="24" rx="5" fill="#1763d0"/><path d="M5 6h14v10H10l-4 3v-3H5z"/></svg>"##

private final class MockRelayProtocol: URLProtocol {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        guard let url = request.url, url.host == "127.0.0.1", url.port == 8766,
              let components = URLComponents(url: url, resolvingAgainstBaseURL: false),
              let method = request.httpMethod else {
            client?.urlProtocol(self, didFailWithError: URLError(.badURL))
            return
        }

        let status: Int
        let mime: String
        let data: Data
        switch (method, components.percentEncodedPath) {
        case ("GET", "/api/status"):
            (status, mime, data) = (200, "application/json", Data(sampleStatus.utf8))
        case ("GET", "/api/notifications"):
            (status, mime, data) = (200, "application/json", Data("[]".utf8))
        case ("POST", "/api/apps/pair"):
            let body = request.httpBody ?? request.httpBodyStream.map(Self.readBody)
            let values = body.flatMap { try? JSONDecoder().decode([String: String].self, from: $0) }
            let valid = values == ["hostPort": "192.0.2.1:5555", "code": "012345"]
            (status, mime, data) = (valid ? 200 : 400, "application/json", Data(#"{"message":"Paired"}"#.utf8))
        case ("POST", "/api/send/clipboard"):
            (status, mime, data) = (409, "application/json", Data(#"{"error":"No phone is connected"}"#.utf8))
        case ("GET", "/api/icons/sample%2Fapp%2Bname"):
            let valid = components.percentEncodedQuery == "name=A%2BB%20%26%20C"
            (status, mime, data) = (valid ? 200 : 400, "image/png", samplePNG)
        case ("GET", "/api/icons/sample.app"):
            (status, mime, data) = (200, "image/png", samplePNG)
        case ("GET", "/api/icons/sample.svg"):
            (status, mime, data) = (200, "image/svg+xml; charset=utf-8", Data(sampleIconSVG.utf8))
        default:
            (status, mime, data) = (404, "application/json", Data())
        }

        let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: nil,
                                       headerFields: ["Content-Type": mime])!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: data)
        client?.urlProtocolDidFinishLoading(self)
    }

    private static func readBody(_ stream: InputStream) -> Data {
        stream.open()
        defer { stream.close() }
        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 1024)
        while true {
            let count = stream.read(&buffer, maxLength: buffer.count)
            guard count > 0 else { return data }
            data.append(contentsOf: buffer.prefix(count))
        }
    }
}
