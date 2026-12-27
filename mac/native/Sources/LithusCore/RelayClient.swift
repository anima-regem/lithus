import Foundation

public struct RelayClient: Sendable {
    public enum Failure: LocalizedError, Equatable {
        case invalidURL
        case invalidResponse
        case http(status: Int, message: String?)

        public var errorDescription: String? {
            switch self {
            case .invalidURL: return "Could not form a Lithus relay URL."
            case .invalidResponse: return "The Lithus relay returned an invalid response."
            case let .http(status, message): return message ?? "The Lithus relay returned HTTP \(status)."
            }
        }
    }

    public struct Icon: Sendable {
        public let data: Data
        public let mimeType: String?
    }

    public enum TestType: String, Sendable {
        case otp
        case missedCall = "missed_call"
    }

    public let port: Int
    private let session: URLSession

    public init(port: Int = 8766, session: URLSession = .shared) {
        self.port = port
        self.session = session
    }

    public func getStatus() async throws -> RelayStatus {
        try await decode(request("/api/status"))
    }

    public func getNotifications() async throws -> [FeedEntry] {
        try await decode(request("/api/notifications"))
    }

    public func updateSettings(_ settings: Settings) async throws -> Settings {
        try await decode(post("/api/settings", settings))
    }

    public func regenerateKey() async throws -> RelayStatus {
        try await decode(request("/api/key/regenerate", method: "POST"))
    }

    public func clearNotifications() async throws {
        _ = try await perform(request("/api/notifications", method: "DELETE"))
    }

    public func sendTest(type: TestType) async throws -> FeedEntry {
        try await decode(post("/api/test", ["type": type.rawValue]))
    }

    public func reply(id: String, text: String) async throws {
        _ = try await perform(post("/api/reply", ["id": id, "text": text]))
    }

    public func decline(id: String) async throws {
        _ = try await perform(post("/api/decline", ["id": id]))
    }

    public func sendLink(url: String) async throws {
        _ = try await perform(post("/api/send/link", ["url": url]))
    }

    public func sendClipboard() async throws {
        _ = try await perform(request("/api/send/clipboard", method: "POST"))
    }

    public func sendFile(url: URL) async throws {
        var upload = try request("/api/send/file", method: "POST", query: [
            URLQueryItem(name: "name", value: url.lastPathComponent),
        ])
        upload.setValue("application/octet-stream", forHTTPHeaderField: "Content-Type")
        let (data, response) = try await session.upload(for: upload, fromFile: url)
        _ = try validate(data, response)
    }

    public func getAppSharingStatus() async throws -> AppSharingStatus {
        try await decode(request("/api/apps/status"))
    }

    public func listApps(serial: String) async throws -> [AndroidApp] {
        try await decode(request("/api/apps/list", query: [URLQueryItem(name: "serial", value: serial)]))
    }

    public func pairWireless(hostPort: String, code: String) async throws -> String {
        let response: Message = try await decode(post("/api/apps/pair", ["hostPort": hostPort, "code": code]))
        return response.message
    }

    public func connectWireless(hostPort: String) async throws -> String {
        let response: Message = try await decode(post("/api/apps/connect", ["hostPort": hostPort]))
        return response.message
    }

    public func openAppWindow(serial: String, packageName: String? = nil, appName: String? = nil,
                              displaySize: String? = nil) async throws -> AppWindow {
        var body = ["serial": serial]
        body["packageName"] = packageName
        body["appName"] = appName
        body["displaySize"] = displaySize
        return try await decode(post("/api/apps/open", body))
    }

    public func closeAppWindow(id: String) async throws {
        _ = try await perform(post("/api/apps/close", ["id": id]))
    }

    public func getBatteryStatus() async throws -> BatteryStatusResponse {
        try await decode(request("/api/battery/status"))
    }

    public func startBatteryMeasurement(serial: String) async throws -> BatteryMeasurementSession {
        let response: BatteryState = try await decode(post("/api/battery/start", ["serial": serial]))
        guard let measurement = response.session else { throw Failure.invalidResponse }
        return measurement
    }

    public func measureBattery(serial: String?) async throws -> (BatteryMeasurementSession?, BatteryMeasurementResult) {
        let body = serial.map { ["serial": $0] } ?? [:]
        let response: BatteryState = try await decode(post("/api/battery/measure", body))
        guard let result = response.result else { throw Failure.invalidResponse }
        return (response.session, result)
    }

    public func cancelBatteryMeasurement() async throws -> BatteryMeasurementResult? {
        let response: BatteryState = try await decode(post("/api/battery/cancel", [String: String]()))
        return response.lastResult
    }

    public func fetchIcon(packageName: String, appName: String? = nil) async throws -> Icon {
        let allowed = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-._~")
        guard !packageName.isEmpty, let segment = packageName.addingPercentEncoding(withAllowedCharacters: allowed)
        else { throw Failure.invalidURL }
        let query = appName.map { [URLQueryItem(name: "name", value: $0)] }
        let (data, response) = try await perform(request("/api/icons/\(segment)", query: query))
        return Icon(data: data, mimeType: response.mimeType)
    }

    public func events(onConnectionChange: (@Sendable (Bool) async -> Void)? = nil) -> AsyncStream<DashboardEvent> {
        AsyncStream { continuation in
            guard let url = try? url("/ws/dashboard", scheme: "ws") else {
                continuation.finish()
                return
            }
            let worker = Task {
                var delay = 1
                let decoder = JSONDecoder()
                while !Task.isCancelled {
                    let socket = session.webSocketTask(with: url)
                    var connected = false
                    socket.resume()
                    await withTaskCancellationHandler {
                        do {
                            while !Task.isCancelled {
                                let message = try await socket.receive()
                                if !connected {
                                    connected = true
                                    delay = 1
                                    await onConnectionChange?(true)
                                }
                                guard !Task.isCancelled else { break }
                                let data: Data
                                switch message {
                                case let .data(value): data = value
                                case let .string(value): data = Data(value.utf8)
                                @unknown default: continue
                                }
                                if let event = try? decoder.decode(DashboardEvent.self, from: data) {
                                    continuation.yield(event)
                                }
                            }
                        } catch {}
                    } onCancel: {
                        socket.cancel(with: .goingAway, reason: nil)
                    }
                    socket.cancel(with: .goingAway, reason: nil)
                    guard !Task.isCancelled else { break }
                    if connected { await onConnectionChange?(false) }
                    do {
                        try await Task.sleep(for: .seconds(delay))
                    } catch {
                        break
                    }
                    delay = min(delay * 2, 30)
                }
                continuation.finish()
            }
            continuation.onTermination = { _ in worker.cancel() }
        }
    }

    private struct Message: Decodable { let message: String }
    private struct ErrorBody: Decodable { let error: String }
    private struct BatteryState: Decodable {
        let session: BatteryMeasurementSession?
        let result: BatteryMeasurementResult?
        let lastResult: BatteryMeasurementResult?
    }

    private func url(_ path: String, scheme: String = "http", query: [URLQueryItem]? = nil) throws -> URL {
        guard (1...65535).contains(port) else { throw Failure.invalidURL }
        var components = URLComponents()
        components.scheme = scheme
        components.host = "127.0.0.1"
        components.port = port
        components.percentEncodedPath = path
        if let query {
            components.queryItems = query
            // Node's URLSearchParams interprets literal plus signs as spaces.
            components.percentEncodedQuery = components.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
        }
        guard let url = components.url else { throw Failure.invalidURL }
        return url
    }

    private func request(_ path: String, method: String = "GET", query: [URLQueryItem]? = nil) throws -> URLRequest {
        var request = URLRequest(url: try url(path, query: query), cachePolicy: .reloadIgnoringLocalCacheData)
        request.httpMethod = method
        return request
    }

    private func post(_ path: String, _ body: some Encodable) throws -> URLRequest {
        var request = try request(path, method: "POST")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(body)
        return request
    }

    private func validate(_ data: Data, _ response: URLResponse) throws -> HTTPURLResponse {
        guard let response = response as? HTTPURLResponse else { throw Failure.invalidResponse }
        guard (200..<300).contains(response.statusCode) else {
            let error = try? JSONDecoder().decode(ErrorBody.self, from: data)
            throw Failure.http(status: response.statusCode, message: error?.error)
        }
        return response
    }

    private func perform(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        let (data, response) = try await session.data(for: request)
        return (data, try validate(data, response))
    }

    private func decode<Value: Decodable>(_ request: URLRequest) async throws -> Value {
        let (data, _) = try await perform(request)
        return try JSONDecoder().decode(Value.self, from: data)
    }
}
