import Cocoa

let iconset = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
let rgb = CGColorSpace(name: CGColorSpace.sRGB)!

func renderIcon(pixels: Int) -> Data {
    let context = CGContext(data: nil, width: pixels, height: pixels, bitsPerComponent: 8,
                            bytesPerRow: 0, space: rgb, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    let scale = CGFloat(pixels) / 1024
    context.scaleBy(x: scale, y: scale)

    let tile = CGPath(roundedRect: CGRect(x: 92, y: 92, width: 840, height: 840),
                      cornerWidth: 184, cornerHeight: 184, transform: nil)
    context.saveGState()
    context.addPath(tile)
    context.clip()
    let colors = [CGColor(red: 0.16, green: 0.50, blue: 0.94, alpha: 1),
                  CGColor(red: 0.10, green: 0.16, blue: 0.43, alpha: 1)] as CFArray
    let gradient = CGGradient(colorsSpace: rgb, colors: colors, locations: [0, 1])!
    context.drawLinearGradient(gradient, start: CGPoint(x: 160, y: 880), end: CGPoint(x: 840, y: 120),
                               options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
    context.restoreGState()

    context.setStrokeColor(CGColor(red: 0.95, green: 0.98, blue: 1, alpha: 1))
    context.setLineWidth(55)
    context.setLineCap(.round)
    context.setLineJoin(.round)
    context.addPath(CGPath(roundedRect: CGRect(x: 237, y: 377, width: 550, height: 326),
                           cornerWidth: 55, cornerHeight: 55, transform: nil))
    context.move(to: CGPoint(x: 512, y: 377))
    context.addLine(to: CGPoint(x: 512, y: 280))
    context.move(to: CGPoint(x: 395, y: 280))
    context.addLine(to: CGPoint(x: 629, y: 280))
    context.strokePath()

    context.setStrokeColor(CGColor(red: 0.37, green: 0.94, blue: 0.91, alpha: 1))
    context.setLineWidth(40)
    context.addLines(between: [CGPoint(x: 320, y: 530), CGPoint(x: 425, y: 530), CGPoint(x: 489, y: 614),
                               CGPoint(x: 552, y: 473), CGPoint(x: 607, y: 530), CGPoint(x: 702, y: 530)])
    context.strokePath()

    return NSBitmapImageRep(cgImage: context.makeImage()!).representation(using: .png, properties: [:])!
}

for size in [16, 32, 128, 256, 512] {
    for scale in [1, 2] {
        let suffix = scale == 2 ? "@2x" : ""
        let name = "icon_\(size)x\(size)\(suffix).png"
        try renderIcon(pixels: size * scale).write(to: iconset.appendingPathComponent(name))
    }
}
