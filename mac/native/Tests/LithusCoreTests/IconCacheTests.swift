import AppKit
import XCTest
@testable import LithusCore

final class IconCacheTests: XCTestCase {
    @MainActor
    func testPNGIsWrittenUnchangedAndInvalidated() async throws {
        let cache = makeCache()
        defer { cache.cleanup() }
        let first = try await cache.icon(for: "sample.app")
        let again = try await cache.icon(for: "sample.app")
        XCTAssertEqual(again.pngURL, first.pngURL)
        XCTAssertTrue(again.image.isValid)
        XCTAssertEqual(try Data(contentsOf: first.pngURL), samplePNG)

        cache.invalidate(packageName: "sample.app")
        XCTAssertFalse(FileManager.default.fileExists(atPath: first.pngURL.path))
        XCTAssertEqual(cache.version(for: "sample.app"), 1)
        let fresh = try await cache.icon(for: "sample.app")
        XCTAssertNotEqual(fresh.pngURL, first.pngURL)
    }

    @MainActor
    func testRelaySVGRasterizesToVisible128PixelPNG() async throws {
        let cache = makeCache()
        defer { cache.cleanup() }
        let icon = try await cache.icon(for: "sample.svg")
        let data = try Data(contentsOf: icon.pngURL)
        XCTAssertEqual(Array(data.prefix(4)), [0x89, 0x50, 0x4e, 0x47])
        let raster = try XCTUnwrap(NSBitmapImageRep(data: data))
        XCTAssertEqual(raster.pixelsWide, 128)
        XCTAssertEqual(raster.pixelsHigh, 128)
        let center = try XCTUnwrap(raster.colorAt(x: 64, y: 64))
        XCTAssertGreaterThan(center.alphaComponent, 0.9)
        XCTAssertGreaterThan(center.redComponent, 0.9)
        let background = try XCTUnwrap(raster.colorAt(x: 16, y: 64))
        XCTAssertGreaterThan(background.blueComponent, background.redComponent)
    }

    @MainActor
    func testRejectsEmptyAndUnsupportedImages() async {
        XCTAssertThrowsError(try IconCache.pngData(from: .init(data: Data(), mimeType: "image/png")))
        XCTAssertThrowsError(try IconCache.pngData(from: .init(data: Data(), mimeType: "image/svg+xml")))
        XCTAssertThrowsError(try IconCache.pngData(from: .init(data: samplePNG, mimeType: "image/jpeg")))
    }

    @MainActor
    func testCleanupRemovesDeterministicDirectoryAndIsSafeWhenRepeated() async throws {
        let cache = makeCache()
        defer { cache.cleanup() }
        cache.cleanup()
        let icon = try await cache.icon(for: "sample.app")
        let directory = icon.pngURL.deletingLastPathComponent()
        XCTAssertEqual(directory.lastPathComponent, "lithus-icon-cache")
        cache.cleanup()
        cache.cleanup()
        XCTAssertFalse(FileManager.default.fileExists(atPath: directory.path))
        let rebuilt = try await cache.icon(for: "sample.app")
        XCTAssertEqual(rebuilt.pngURL.deletingLastPathComponent(), directory)
    }

    @MainActor
    private func makeCache() -> IconCache {
        let base = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: base) }
        return IconCache(relay: mockRelay(), directory: base)
    }
}
