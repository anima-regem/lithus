import Foundation

public struct Settings: Codable, Equatable, Sendable {
    public var autoCopyOtp: Bool
    public var soundEnabled: Bool
    public var autoSendClipboard: Bool
    public var mutedApps: [String]
}

public struct ConnectedDevice: Codable, Equatable, Identifiable, Sendable {
    public let id: String
    public let name: String
}

public struct RelayStatus: Codable, Equatable, Sendable {
    public let name: String
    public let version: String
    public let lanIp: String
    public let port: Int
    public let dashboardPort: Int
    public let pairingUri: String
    public let key: String
    public let pin: String
    public let qrSvg: String
    public var connectedDevices: [ConnectedDevice]
    public var settings: Settings
}

public enum NotificationCategory: String, Codable, Sendable {
    case otp
    case incomingCall = "incoming_call"
    case missedCall = "missed_call"
    case message
    case other
}

public struct FeedEntry: Codable, Equatable, Identifiable, Sendable {
    public let id: String
    public let appName: String
    public let packageName: String
    public let title: String
    public let text: String
    public let timestamp: Int64
    public let category: NotificationCategory
    public let muted: Bool
    public let iconUrl: String
    public let otpCode: String?
    public var replyId: String?
    public var callId: String?
}

public struct ReceivedItem: Codable, Equatable, Identifiable, Sendable {
    public let id = UUID()
    public let timestamp = Date()
    public let title: String
    public let text: String

    private enum CodingKeys: String, CodingKey {
        case title, text
    }
}

public struct AdbDevice: Codable, Equatable, Identifiable, Sendable {
    public var id: String { serial }
    public let serial: String
    public let state: String
    public let model: String?
    public let transport: String?
}

public struct AndroidApp: Codable, Equatable, Identifiable, Sendable {
    public var id: String { packageName }
    public let packageName: String
    public let label: String
}

public struct AppWindow: Codable, Equatable, Identifiable, Sendable {
    public let id: String
    public let serial: String
    public let packageName: String?
    public let appName: String
    public let startedAt: Int64
    public let pid: Int
}

public struct AppSharingStatus: Codable, Equatable, Sendable {
    public let adbAvailable: Bool
    public let scrcpyAvailable: Bool
    public let scrcpyVersion: String?
    public let supportsAppWindows: Bool
    public let devices: [AdbDevice]
    public var windows: [AppWindow]
}

public struct BatteryMeasurementSession: Decodable, Equatable, Sendable {
    public let serial: String
    public let startedAt: Int64
}

public struct BatteryMeasurementResult: Decodable, Equatable, Sendable {
    public enum Status: String, Decodable, Sendable {
        case ok, reset
        case tooShort = "too_short"
        case missingData = "missing_data"
        case missingApp = "missing_app"
    }

    public let serial: String
    public let measuredAt: Int64
    public let status: Status
    public let estimatedMah: Double?
    public let capacityMah: Double?
    public let timeOnBatteryMs: Int64?
    public let timeOnExternalPowerMs: Int64?
    public let statsResetAtMs: Int64?
    public let uid: String?
    public let startClockTime: String?
    public let currentlyOnBattery: Bool?
    public let minDurationMs: Int64
    public let percentOfCapacity: Double?
    public let percentPer24Hours: Double?
    public let meetsGoal: Bool?
    public let reason: String?

    public var dailyRateLabel: String? {
        guard status == .ok, let percentPer24Hours else { return nil }
        if percentPer24Hours > 0 && percentPer24Hours < 0.01 {
            return "< \((0.01).formatted(.number.precision(.fractionLength(2))))% / 24h"
        }
        return "\(percentPer24Hours.formatted(.number.precision(.fractionLength(2))))% / 24h"
    }
}

public struct BatteryStatusResponse: Decodable, Equatable, Sendable {
    public let adbAvailable: Bool
    public let devices: [AdbDevice]
    public internal(set) var session: BatteryMeasurementSession?
    public internal(set) var lastResult: BatteryMeasurementResult?
}

public enum DashboardEvent: Decodable, Sendable {
    case notification(FeedEntry)
    case devices([ConnectedDevice])
    case status(RelayStatus)
    case cleared
    case closed(id: String)
    case appIcon(packageName: String)
    case appWindows([AppWindow])
    case received(ReceivedItem)

    private enum CodingKeys: String, CodingKey {
        case type, payload, id, packageName
    }

    private enum Kind: String, Decodable {
        case notification, devices, status, cleared, closed, received
        case appIcon = "app_icon"
        case appWindows = "app_windows"
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        switch try container.decode(Kind.self, forKey: .type) {
        case .notification: self = .notification(try container.decode(FeedEntry.self, forKey: .payload))
        case .devices: self = .devices(try container.decode([ConnectedDevice].self, forKey: .payload))
        case .status: self = .status(try container.decode(RelayStatus.self, forKey: .payload))
        case .cleared: self = .cleared
        case .closed: self = .closed(id: try container.decode(String.self, forKey: .id))
        case .appIcon: self = .appIcon(packageName: try container.decode(String.self, forKey: .packageName))
        case .appWindows: self = .appWindows(try container.decode([AppWindow].self, forKey: .payload))
        case .received: self = .received(try container.decode(ReceivedItem.self, forKey: .payload))
        }
    }
}
