import AppKit
import LithusCore
import SwiftUI

enum GlassTheme {
    static let cardRadius: CGFloat = 16
    static let fieldRadius: CGFloat = 12
    static let spacing: CGFloat = 16

    static let canvas = token(0xDCEBF0, 0x192D42)
    static let readingSurface = token(0xF4F9FC, 0x21364B)
    static let recessedWell = token(0xE2EFF4, 0x2C4358)
    static let glassTint = token(0xF4FAFD, 0x1F344A, lightAlpha: 0.68, darkAlpha: 0.78)
    static let topSpecular = token(0xFFFFFF, 0xFFFFFF, lightAlpha: 0.65, darkAlpha: 0.22)
    static let bottomSpecular = token(0x7091A6, 0x94B8D3, lightAlpha: 0.30, darkAlpha: 0.17)
    static let divider = token(0x27465C, 0xD1EDFF, lightAlpha: 0.15, darkAlpha: 0.16)
    static let primaryText = token(0x14283D, 0xF0F7FD)
    static let secondaryText = token(0x40586C, 0xC2D8E8)
    static let focus = token(0x176E9D, 0x92D4F3)
    static let primaryFill = token(0x17628B, 0xA8DDF6)
    static let primaryInk = token(0xFFFFFF, 0x152C42)
    static let connected = token(0x226746, 0xA0E3C2)
    static let decline = token(0x9B243C, 0xFFC0CC)

    static let paneTitle = Font.system(size: 28, weight: .semibold)
    static let sectionTitle = Font.system(size: 16, weight: .semibold)
    static let body = Font.system(size: 14)
    static let rowTitle = Font.system(size: 14, weight: .semibold)
    static let metadata = Font.system(size: 12)
    static let timestamp = metadata.monospacedDigit()
    static let otp = paneTitle.monospacedDigit()

    private static func token(_ light: UInt32, _ dark: UInt32, lightAlpha: Double = 1, darkAlpha: Double = 1) -> Color {
        Color(nsColor: NSColor(name: nil) { appearance in
            let isDark = appearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
            let hex = isDark ? dark : light
            return NSColor(srgbRed: Double((hex >> 16) & 0xFF) / 255, green: Double((hex >> 8) & 0xFF) / 255,
                           blue: Double(hex & 0xFF) / 255, alpha: isDark ? darkAlpha : lightAlpha)
        })
    }
}

struct GlassSurface<S: InsettableShape>: ViewModifier {
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    @Environment(\.displayScale) private var displayScale
    let shape: S
    var interactive = false

    func body(content: Content) -> some View {
        if reduceTransparency {
            content
                .background(GlassTheme.readingSurface, in: shape)
                .overlay { shape.strokeBorder(GlassTheme.divider, lineWidth: 1 / displayScale).allowsHitTesting(false) }
        } else if #available(macOS 26.0, *) {
            content.glassEffect(interactive ? .regular.interactive() : .regular, in: shape)
                .overlay { specularRim }
        } else {
            content
                .background {
                    shape.fill(GlassTheme.glassTint).background(.ultraThinMaterial, in: shape)
                }
                .overlay { specularRim }
        }
    }

    private var specularRim: some View {
        shape.strokeBorder(
            LinearGradient(colors: [GlassTheme.topSpecular, GlassTheme.bottomSpecular],
                           startPoint: .top, endPoint: .bottom),
            lineWidth: 1 / displayScale
        )
        .allowsHitTesting(false)
    }
}

struct ReadingCard: ViewModifier {
    func body(content: Content) -> some View {
        content.padding(GlassTheme.spacing)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(GlassTheme.readingSurface, in: .rect(cornerRadius: GlassTheme.cardRadius))
            .overlay {
                RoundedRectangle(cornerRadius: GlassTheme.cardRadius).strokeBorder(GlassTheme.divider)
                    .allowsHitTesting(false)
            }
    }
}

struct GlassPill: ViewModifier {
    func body(content: Content) -> some View {
        content.padding(.horizontal, 12).padding(.vertical, 4)
            .modifier(GlassSurface(shape: Capsule()))
    }
}

struct ReadingField: ViewModifier {
    @FocusState private var localFocus: Bool
    var focus: FocusState<Bool>.Binding? = nil
    var recessed = false

    func body(content: Content) -> some View {
        let binding = focus ?? $localFocus
        content
            .textFieldStyle(.plain)
            .focused(binding)
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .background(recessed ? GlassTheme.recessedWell : GlassTheme.readingSurface, in: shape)
            .overlay {
                shape
                    .strokeBorder(binding.wrappedValue ? GlassTheme.focus : GlassTheme.divider,
                                  lineWidth: binding.wrappedValue ? 2 : 1)
                    .allowsHitTesting(false)
            }
    }

    private var shape: RoundedRectangle {
        RoundedRectangle(cornerRadius: recessed ? 100 : GlassTheme.fieldRadius)
    }
}

struct GlassPillButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var enabled
    var selected = false

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(GlassTheme.metadata.weight(.semibold))
            .padding(.horizontal, 10).padding(.vertical, 6)
            .foregroundStyle(GlassTheme.primaryText)
            .background(selected ? GlassTheme.recessedWell : .clear, in: Capsule())
            .contentShape(.capsule)
            .modifier(GlassSurface(shape: Capsule(), interactive: true))
            .overlay {
                Capsule().strokeBorder(selected ? GlassTheme.focus.opacity(0.65) : GlassTheme.divider)
                    .allowsHitTesting(false)
            }
            .opacity(enabled ? (configuration.isPressed ? 0.8 : 1) : 0.5)
    }
}

struct PrimaryCapsuleButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(GlassTheme.rowTitle)
            .padding(.horizontal, 12).padding(.vertical, 6)
            .foregroundStyle(GlassTheme.primaryInk)
            .background(GlassTheme.primaryFill, in: Capsule())
            .contentShape(.capsule)
            .opacity(enabled ? (configuration.isPressed ? 0.8 : 1) : 0.5)
    }
}

struct DeclineCapsuleButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var enabled
    @Environment(\.displayScale) private var displayScale

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(GlassTheme.metadata.weight(.semibold))
            .padding(.horizontal, 10).padding(.vertical, 6)
            .foregroundStyle(GlassTheme.decline)
            .contentShape(.capsule)
            .modifier(GlassSurface(shape: Capsule(), interactive: true))
            .overlay {
                Capsule().strokeBorder(GlassTheme.decline.opacity(0.65), lineWidth: 1 / displayScale)
                    .allowsHitTesting(false)
            }
            .opacity(enabled ? (configuration.isPressed ? 0.8 : 1) : 0.5)
    }
}

struct GlassSectionHeader: View {
    let title: String
    var subtitle: String? = nil
    var isPaneTitle = false

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title)
                .font(isPaneTitle ? GlassTheme.paneTitle : GlassTheme.sectionTitle)
                .accessibilityAddTraits(.isHeader)
            if let subtitle {
                Text(subtitle).font(GlassTheme.body).foregroundStyle(GlassTheme.secondaryText)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct LithusMarkShape: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        path.move(to: CGPoint(x: 12, y: 17))
        path.addArc(center: CGPoint(x: 16, y: 17), radius: 4,
                    startAngle: .degrees(180), endAngle: .degrees(360), clockwise: false)
        path.addLine(to: CGPoint(x: 20, y: 32))
        path.addArc(center: CGPoint(x: 28, y: 32), radius: 8,
                    startAngle: .degrees(180), endAngle: .degrees(90), clockwise: true)
        path.addLine(to: CGPoint(x: 48, y: 40))
        path.addArc(center: CGPoint(x: 48, y: 44), radius: 4,
                    startAngle: .degrees(270), endAngle: .degrees(90), clockwise: false)
        path.addLine(to: CGPoint(x: 28, y: 48))
        path.addArc(center: CGPoint(x: 28, y: 32), radius: 16,
                    startAngle: .degrees(90), endAngle: .degrees(180), clockwise: false)
        path.closeSubpath()
        path.addRoundedRect(in: CGRect(x: 38, y: 13, width: 14, height: 8), cornerSize: CGSize(width: 4, height: 4))

        let scale = min(rect.width, rect.height) / 64
        return path.applying(CGAffineTransform(a: scale, b: 0, c: 0, d: scale,
                                               tx: rect.midX - 32 * scale, ty: rect.midY - 32 * scale))
    }
}

enum LithusMarkImage {
    static func template(size: CGFloat = 16) -> NSImage {
        let image = NSImage(size: NSSize(width: size, height: size), flipped: true) { rect in
            guard let context = NSGraphicsContext.current?.cgContext else { return false }
            context.setFillColor(NSColor.black.cgColor)
            context.addPath(LithusMarkShape().path(in: rect).cgPath)
            context.fillPath()
            return true
        }
        image.isTemplate = true
        image.accessibilityDescription = "Lithus"
        return image
    }
}

struct AppIconView: View {
    @Environment(AppContext.self) private var context
    @State private var icon: Image?

    let packageName: String
    let appName: String
    var size: CGFloat = 24

    var body: some View {
        let version = context.store.iconCache.version(for: packageName)
        ZStack {
            RoundedRectangle(cornerRadius: size * 0.24).fill(GlassTheme.recessedWell)
            if let icon {
                icon.resizable().scaledToFit()
            } else {
                Text(appName.first.map { String($0).uppercased() } ?? "?")
                    .font(.system(size: size * 0.46, weight: .semibold))
                    .foregroundStyle(GlassTheme.secondaryText)
            }
        }
        .frame(width: size, height: size)
        .clipShape(.rect(cornerRadius: size * 0.24))
        .accessibilityHidden(true)
        .task(id: IconRequest(packageName: packageName, appName: appName, version: version)) {
            icon = nil
            if let entry = try? await context.store.iconCache.icon(for: packageName, appName: appName), !Task.isCancelled {
                icon = Image(nsImage: entry.image)
            }
        }
    }

    private struct IconRequest: Equatable {
        let packageName: String
        let appName: String
        let version: UInt64
    }
}

struct ConnectionBadge: View {
    let connected: Bool
    var disconnectedLabel = "Disconnected"

    var body: some View {
        Label(connected ? "Connected" : disconnectedLabel,
              systemImage: connected ? "checkmark.circle.fill" : "circle.dashed")
            .font(GlassTheme.metadata.weight(.semibold))
            .foregroundStyle(connected ? GlassTheme.connected : GlassTheme.secondaryText)
            .modifier(GlassPill())
    }
}
