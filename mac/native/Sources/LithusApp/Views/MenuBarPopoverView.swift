import AppKit
import LithusCore
import SwiftUI

struct MenuBarPopoverView: View {
    @Environment(AppContext.self) private var context

    var body: some View {
        VStack(alignment: .leading, spacing: 13) {
            HStack {
                Text("Lithus").font(GlassTheme.sectionTitle)
                Spacer()
                ConnectionBadge(connected: context.store.isConnected && !context.store.connectedDevices.isEmpty)
            }
            Text("Latest notifications").font(GlassTheme.rowTitle).foregroundStyle(GlassTheme.secondaryText)
            if context.store.notifications.isEmpty {
                Text("No notifications yet.").foregroundStyle(GlassTheme.secondaryText)
                Spacer()
            } else {
                ScrollView {
                    VStack(alignment: .leading, spacing: 12) {
                        ForEach(context.store.notifications.prefix(5)) { entry in
                            notificationRow(entry)
                        }
                    }
                }
                .padding(8)
                .background(GlassTheme.readingSurface, in: .rect(cornerRadius: GlassTheme.fieldRadius))
            }
            if let otp = context.store.notifications.first(where: { $0.otpCode != nil })?.otpCode {
                Button("Copy Latest OTP", systemImage: "document.on.document") {
                    copyToClipboard(otp)
                    context.notice = "Code copied."
                }
            }
            HStack {
                Button("Send Clipboard", systemImage: "clipboard") {
                    context.perform("Clipboard sent.") {
                        do {
                            try await context.store.sendClipboard()
                        } catch {
                            context.showWindow?()
                            throw error
                        }
                    }
                }
                Spacer()
                Button("Open Lithus") { context.showWindow?() }
                Button("Quit") { NSApp.terminate(nil) }
            }
            if let notice = context.notice {
                Text(notice).font(GlassTheme.metadata).foregroundStyle(GlassTheme.secondaryText).lineLimit(1)
            }
        }
        .buttonStyle(GlassPillButtonStyle())
        .font(GlassTheme.body)
        .foregroundStyle(GlassTheme.primaryText)
        .padding(12)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .modifier(GlassSurface(shape: RoundedRectangle(cornerRadius: GlassTheme.cardRadius)))
        .padding(8)
        .frame(width: 340, height: 420)
        .background(GlassTheme.canvas)
    }

    private func notificationRow(_ entry: FeedEntry) -> some View {
        HStack(spacing: 9) {
            AppIconView(packageName: entry.packageName, appName: entry.appName)
            VStack(alignment: .leading, spacing: 2) {
                Text(entry.appName).font(GlassTheme.metadata.weight(.semibold))
                Text(Self.preview(title: entry.title, text: entry.text, otpCode: entry.otpCode))
                    .font(GlassTheme.metadata).lineLimit(1)
                Text(Date(timeIntervalSince1970: Double(entry.timestamp) / 1000), style: .relative)
                    .font(GlassTheme.timestamp).foregroundStyle(GlassTheme.secondaryText)
            }
            Spacer()
            if let otp = entry.otpCode {
                Button("Copy OTP", systemImage: "document.on.document") {
                    copyToClipboard(otp)
                    context.notice = "Code copied."
                }
                .labelStyle(.iconOnly)
                .help("Copy OTP")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    static func preview(title: String, text: String, otpCode: String?) -> String {
        if otpCode != nil { return "One-time code received" }
        if !title.isEmpty { return title }
        return text.isEmpty ? "New notification" : text
    }
}
