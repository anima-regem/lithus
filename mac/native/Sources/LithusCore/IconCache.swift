import AppKit
import Observation

@MainActor
@Observable
public final class IconCache {
    public struct Entry {
        public let image: NSImage
        public let pngURL: URL
    }

    public enum Failure: LocalizedError {
        case unsupportedImage
        case invalidImage

        public var errorDescription: String? {
            switch self {
            case .unsupportedImage: return "The relay icon is not PNG or SVG."
            case .invalidImage: return "The relay icon could not be decoded."
            }
        }
    }

    private let relay: RelayClient
    private let directory: URL
    private var versions: [String: UInt64] = [:]
    @ObservationIgnored private var entries: [String: Entry] = [:]
    @ObservationIgnored private var pending: [String: Task<Entry, Error>] = [:]

    public init(relay: RelayClient, directory: URL = FileManager.default.temporaryDirectory) {
        self.relay = relay
        self.directory = directory.appendingPathComponent("lithus-icon-cache", isDirectory: true)
    }

    public func version(for packageName: String) -> UInt64 {
        versions[packageName, default: 0]
    }

    public func icon(for packageName: String, appName: String? = nil) async throws -> Entry {
        if let entry = entries[packageName], FileManager.default.fileExists(atPath: entry.pngURL.path) {
            return entry
        }
        if let task = pending[packageName] {
            return try await task.value
        }
        let task = Task { [self] in
            let response = try await relay.fetchIcon(packageName: packageName, appName: appName)
            try Task.checkCancellation()
            let png = try Self.pngData(from: response)
            guard let image = NSImage(data: png) else { throw Failure.invalidImage }
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            let url = directory.appendingPathComponent(UUID().uuidString).appendingPathExtension("png")
            try png.write(to: url, options: .atomic)
            let entry = Entry(image: image, pngURL: url)
            entries[packageName] = entry
            return entry
        }
        pending[packageName] = task
        let version = version(for: packageName)
        defer {
            if version == self.version(for: packageName) {
                pending[packageName] = nil
            }
        }
        return try await task.value
    }

    public func invalidate(packageName: String) {
        pending.removeValue(forKey: packageName)?.cancel()
        if let entry = entries.removeValue(forKey: packageName) {
            try? FileManager.default.removeItem(at: entry.pngURL)
        }
        versions[packageName, default: 0] &+= 1
    }

    public func cleanup() {
        for packageName in Set(entries.keys).union(pending.keys) {
            versions[packageName, default: 0] &+= 1
        }
        for task in pending.values { task.cancel() }
        pending.removeAll()
        entries.removeAll()
        try? FileManager.default.removeItem(at: directory)
    }

    static func pngData(from icon: RelayClient.Icon) throws -> Data {
        let mimeType = icon.mimeType?.split(separator: ";", maxSplits: 1).first?.lowercased()
        switch mimeType {
        case "image/png":
            let signature: [UInt8] = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
            guard icon.data.starts(with: signature), NSBitmapImageRep(data: icon.data)?.cgImage != nil else {
                throw Failure.invalidImage
            }
            return icon.data
        case "image/svg+xml":
            let size = 128
            guard let image = NSImage(data: icon.data), image.isValid,
                  let context = CGContext(data: nil, width: size, height: size, bitsPerComponent: 8,
                                          bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
                                          bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else {
                throw Failure.invalidImage
            }

            NSGraphicsContext.saveGraphicsState()
            defer { NSGraphicsContext.restoreGraphicsState() }
            NSGraphicsContext.current = NSGraphicsContext(cgContext: context, flipped: false)
            image.draw(in: NSRect(x: 0, y: 0, width: size, height: size),
                       from: .zero, operation: .sourceOver, fraction: 1)
            guard let raster = context.makeImage(),
                  let png = NSBitmapImageRep(cgImage: raster).representation(using: .png, properties: [:]) else {
                throw Failure.invalidImage
            }
            return png
        default:
            throw Failure.unsupportedImage
        }
    }
}
