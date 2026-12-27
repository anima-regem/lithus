import LithusCore
import SwiftUI
import UserNotifications

struct SettingsView: View {
    @Environment(AppContext.self) private var context

    var body: some View {
        GlassSectionHeader(title: "Settings", subtitle: "Choose what Lithus shares and how macOS alerts you.", isPaneTitle: true)
        VStack(alignment: .leading, spacing: 12) {
            GlassSectionHeader(title: "Preferences")
            setting("Auto-copy OTPs", for: \.autoCopyOtp)
            setting("Auto-send Mac Clipboard", for: \.autoSendClipboard)
            setting("Notification Sound", for: \.soundEnabled)
            if context.store.settings == nil {
                Text("Settings will be available when the relay connects.").foregroundStyle(GlassTheme.secondaryText)
            }
        }
        .modifier(ReadingCard())

        VStack(alignment: .leading, spacing: 12) {
            GlassSectionHeader(title: "Muted Apps")
            if let settings = context.store.settings, !settings.mutedApps.isEmpty {
                ForEach(settings.mutedApps, id: \.self) { packageName in
                    let appName = context.store.notifications.first { $0.packageName == packageName }?.appName ?? packageName
                    HStack {
                        AppIconView(packageName: packageName, appName: appName)
                        Text(appName)
                        Spacer()
                        Button("Unmute") { context.setMuted(packageName, to: false) }
                            .buttonStyle(GlassPillButtonStyle())
                            .disabled(context.savingSettings)
                    }
                }
            } else {
                Text("No muted apps.").foregroundStyle(GlassTheme.secondaryText)
            }
        }
        .modifier(ReadingCard())

        VStack(alignment: .leading, spacing: 12) {
            GlassSectionHeader(title: "macOS Notifications")
            HStack {
                Text(permissionLabel).foregroundStyle(GlassTheme.secondaryText)
                Spacer()
                if context.notifications.isAvailable {
                    if context.notifications.authorizationStatus == .notDetermined {
                        Button("Enable Notifications") {
                            context.perform { try await context.notifications.requestAuthorization() }
                        }
                    } else {
                        Button("Open System Settings") { context.notifications.openSystemSettings() }
                    }
                }
            }
        }
        .buttonStyle(GlassPillButtonStyle())
        .modifier(ReadingCard())
        .task { await context.notifications.refreshAuthorization() }

        HStack {
            Button("View Logs", systemImage: "doc.text") { context.openLogs() }
            Button("Open Web Dashboard", systemImage: "safari") { context.openDashboard() }
            Spacer()
        }
        .buttonStyle(GlassPillButtonStyle())
        .modifier(ReadingCard())
    }

    private func setting(_ title: String, for keyPath: WritableKeyPath<LithusCore.Settings, Bool>) -> some View {
        Toggle(title, isOn: Binding(get: { context.store.settings?[keyPath: keyPath] ?? false },
                                    set: { context.setSetting(keyPath, to: $0) }))
            .disabled(context.store.settings == nil || context.savingSettings)
    }

    private var permissionLabel: String {
        guard context.notifications.isAvailable else { return "Available in the installed Lithus app." }
        switch context.notifications.authorizationStatus {
        case .notDetermined: return "Not yet enabled"
        case .denied: return "Not allowed"
        case .authorized: return "Allowed"
        case .provisional: return "Allowed quietly"
        @unknown default: return "Permission status unavailable"
        }
    }
}
