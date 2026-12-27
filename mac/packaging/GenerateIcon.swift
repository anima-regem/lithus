import Cocoa

guard CommandLine.arguments.count == 2 else {
    FileHandle.standardError.write(Data("Usage: GenerateIcon.swift OUTPUT.iconset\n".utf8))
    exit(2)
}

let iconset = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
let artwork = URL(fileURLWithPath: #filePath)
    .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
    .appendingPathComponent("design/logo/lithus-icon.svg")
let source = try Data(contentsOf: artwork)
guard let image = NSImage(data: source), image.isValid else {
    throw CocoaError(.fileReadCorruptFile, userInfo: [NSURLErrorKey: artwork])
}
try FileManager.default.createDirectory(at: iconset, withIntermediateDirectories: true)

func renderIcon(pixels: Int) throws -> Data {
    guard let rgb = CGColorSpace(name: CGColorSpace.sRGB),
          let context = CGContext(data: nil, width: pixels, height: pixels, bitsPerComponent: 8,
                                  bytesPerRow: 0, space: rgb, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
    else { throw CocoaError(.fileWriteUnknown) }

    NSGraphicsContext.saveGraphicsState()
    defer { NSGraphicsContext.restoreGraphicsState() }
    NSGraphicsContext.current = NSGraphicsContext(cgContext: context, flipped: false)
    image.draw(in: CGRect(x: 0, y: 0, width: pixels, height: pixels),
               from: .zero, operation: .sourceOver, fraction: 1)

    guard let raster = context.makeImage(),
          let png = NSBitmapImageRep(cgImage: raster).representation(using: .png, properties: [:]) else {
        throw CocoaError(.fileWriteUnknown)
    }
    return png
}

for size in [16, 32, 128, 256, 512] {
    for scale in [1, 2] {
        let suffix = scale == 2 ? "@2x" : ""
        let name = "icon_\(size)x\(size)\(suffix).png"
        try renderIcon(pixels: size * scale).write(to: iconset.appendingPathComponent(name))
    }
}
