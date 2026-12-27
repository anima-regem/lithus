import CoreImage
import CoreImage.CIFilterBuiltins
import SwiftUI

struct PairingView: View {
    @Environment(AppContext.self) private var context
    @State private var confirmRegenerate = false

    var body: some View {
        GlassSectionHeader(title: "Pairing", subtitle: "Connect your Android phone securely on the same Wi-Fi network.", isPaneTitle: true)
        if let status = context.store.status {
            VStack(alignment: .leading, spacing: 14) {
                GlassSectionHeader(title: "Scan to pair", subtitle: "Open Lithus on your Android phone and scan this code.")
                if let image = PairingQRCode.image(for: status.pairingUri) {
                    Image(decorative: image, scale: 1)
                        .interpolation(.none)
                        .padding(12)
                        .background(.white, in: .rect(cornerRadius: GlassTheme.fieldRadius))
                        .accessibilityLabel("Pairing QR code")
                } else {
                    Text("Could not generate a QR code. You can copy the pairing URI instead.").foregroundStyle(GlassTheme.secondaryText)
                }
                HStack {
                    Text("Pairing URI").font(GlassTheme.rowTitle)
                    Spacer()
                    Button("Copy", systemImage: "document.on.document") {
                        copyToClipboard(status.pairingUri)
                        context.notice = "Pairing URI copied."
                    }
                }
                Text(status.pairingUri).font(GlassTheme.metadata).foregroundStyle(GlassTheme.secondaryText).textSelection(.enabled)
            }
            .buttonStyle(GlassPillButtonStyle())
            .modifier(ReadingCard())

            VStack(alignment: .leading, spacing: 12) {
                GlassSectionHeader(title: "Connection Details")
                LabeledContent("LAN IP", value: status.lanIp).textSelection(.enabled)
                LabeledContent("Port", value: String(status.port)).textSelection(.enabled)
                LabeledContent("Cert Pin") {
                    Text(status.pin).font(GlassTheme.body).textSelection(.enabled)
                }
                Button("Regenerate Key…", role: .destructive) { confirmRegenerate = true }
                    .buttonStyle(DeclineCapsuleButtonStyle())
            }
            .modifier(ReadingCard())
            .alert("Regenerate pairing key?", isPresented: $confirmRegenerate) {
                Button("Cancel", role: .cancel) {}
                Button("Regenerate Key", role: .destructive) {
                    context.perform("Pairing key regenerated.") { try await context.store.regenerateKey() }
                }
            } message: {
                Text("Existing devices will disconnect. Scan the new code to pair them again.")
            }
        } else {
            Text("The pairing code will appear when the local relay connects.")
                .foregroundStyle(GlassTheme.secondaryText)
                .frame(maxWidth: .infinity, alignment: .leading)
                .modifier(ReadingCard())
        }

        VStack(alignment: .leading, spacing: 12) {
            GlassSectionHeader(title: "Connected Devices")
            if context.store.connectedDevices.isEmpty {
                Text("No connected phones.").foregroundStyle(GlassTheme.secondaryText)
            } else {
                ForEach(context.store.connectedDevices) { device in
                    Label(device.name, systemImage: "iphone")
                }
            }
        }
        .modifier(ReadingCard())
    }
}

enum PairingQRCode {
    private static let context = CIContext()

    static func image(for uri: String) -> CGImage? {
        guard !uri.isEmpty else { return nil }
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(uri.utf8)
        filter.correctionLevel = "M"
        guard let code = filter.outputImage else { return nil }
        let scale = max(1, floor(224 / code.extent.width))
        let scaled = code.samplingNearest().transformed(by: CGAffineTransform(scaleX: scale, y: scale))
        return context.createCGImage(scaled, from: scaled.extent)
    }
}
