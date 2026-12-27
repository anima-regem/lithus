import LithusCore
import SwiftUI

struct NotificationsView: View {
    @Environment(AppContext.self) private var context
    @State private var filter: Filter = .all
    @State private var query = ""
    @State private var confirmClear = false
    @FocusState private var searchFocused: Bool

    private enum Filter: String, CaseIterable {
        case all = "All", otps = "OTPs", messages = "Messages", calls = "Calls"

        func includes(_ category: NotificationCategory) -> Bool {
            switch self {
            case .all: return true
            case .otps: return category == .otp
            case .calls: return category == .incomingCall || category == .missedCall
            case .messages: return category == .message
            }
        }
    }

    private var entries: [FeedEntry] {
        let search = query.trimmingCharacters(in: .whitespacesAndNewlines)
        return context.store.notifications.filter { entry in
            filter.includes(entry.category) && (search.isEmpty ||
                [entry.appName, entry.title, entry.text, entry.packageName].contains {
                    $0.localizedCaseInsensitiveContains(search)
                })
        }
    }

    var body: some View {
        GlassSectionHeader(title: "Notifications", subtitle: "Read and act on notifications from your Android phone.",
                           isPaneTitle: true)
        latestOTP
        HStack(spacing: 8) {
            ForEach(Filter.allCases, id: \.self) { item in
                Button { filter = item } label: {
                    Text(item.rawValue)
                        .font(filter == item ? GlassTheme.rowTitle : GlassTheme.body)
                        .foregroundStyle(filter == item ? GlassTheme.primaryText : GlassTheme.secondaryText)
                        .padding(.horizontal, 12).padding(.vertical, 6)
                        .background(filter == item ? GlassTheme.recessedWell : GlassTheme.readingSurface, in: Capsule())
                        .overlay {
                            Capsule().strokeBorder(filter == item ? GlassTheme.focus : GlassTheme.divider)
                                .allowsHitTesting(false)
                        }
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(filter == item ? .isSelected : [])
            }
            Spacer()
            TextField("Search notifications", text: $query)
                .modifier(ReadingField(focus: $searchFocused))
                .frame(maxWidth: 215)
        }
        .onChange(of: context.focusNotificationSearch, initial: true) { _, requested in
            guard requested else { return }
            searchFocused = true
            context.focusNotificationSearch = false
        }
        HStack {
            Menu("Send Test") {
                Button("Send Test OTP") { context.perform("Test OTP sent.") { try await context.store.sendTest(type: .otp) } }
                Button("Send Test Missed Call") {
                    context.perform("Test missed call sent.") { try await context.store.sendTest(type: .missedCall) }
                }
            }
            Spacer()
            Button("Clear Feed", systemImage: "trash", role: .destructive) { confirmClear = true }
                .disabled(context.store.notifications.isEmpty)
        }
        .confirmationDialog("Clear the notification feed?", isPresented: $confirmClear, titleVisibility: .visible) {
            Button("Clear Feed", role: .destructive) {
                context.perform("Feed cleared.") { try await context.store.clearNotifications() }
            }
        }
        if entries.isEmpty {
            ContentUnavailableView(context.store.notifications.isEmpty ? "No notifications yet" : "No matching notifications",
                                   systemImage: "bell.slash",
                                   description: Text(context.store.notifications.isEmpty ?
                                                     "Pair your phone or send a test notification to get started." :
                                                     "Try a different search or filter."))
                .frame(maxWidth: .infinity)
                .modifier(ReadingCard())
        } else {
            LazyVStack(spacing: 12) {
                ForEach(entries) { entry in NotificationCard(entry: entry) }
            }
        }
    }

    private var latestOTP: some View {
        let entry = context.store.notifications.first { $0.otpCode != nil }
        return HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                Text("Latest OTP").font(GlassTheme.sectionTitle)
                if let code = entry?.otpCode {
                    Text(code).font(GlassTheme.otp).textSelection(.enabled)
                } else {
                    Text("No code received yet").foregroundStyle(GlassTheme.secondaryText)
                }
            }
            Spacer()
            if let enabled = context.store.settings?.autoCopyOtp {
                Label(enabled ? "Auto-copy on" : "Auto-copy off", systemImage: enabled ? "checkmark.circle" : "minus.circle")
                    .font(GlassTheme.metadata)
                    .foregroundStyle(enabled ? GlassTheme.connected : GlassTheme.secondaryText)
                    .modifier(GlassPill())
            }
            if let code = entry?.otpCode {
                Button("Copy", systemImage: "document.on.document") {
                    copyToClipboard(code)
                    context.notice = "Code copied."
                }
                .buttonStyle(PrimaryAction())
            }
        }
        .padding(16)
        .background(GlassTheme.recessedWell, in: .rect(cornerRadius: GlassTheme.fieldRadius))
    }
}

private struct NotificationCard: View {
    @Environment(AppContext.self) private var context
    @State private var declining = false
    @State private var windowDevices: [AdbDevice] = []
    @State private var chooseDevice = false
    let entry: FeedEntry

    private var muted: Bool { context.store.settings?.mutedApps.contains(entry.packageName) ?? entry.muted }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .top, spacing: 12) {
                AppIconView(packageName: entry.packageName, appName: entry.appName)
                VStack(alignment: .leading, spacing: 4) {
                    Text(entry.appName).font(GlassTheme.metadata).foregroundStyle(GlassTheme.secondaryText)
                    if !entry.title.isEmpty { Text(entry.title).font(GlassTheme.rowTitle) }
                    if !entry.text.isEmpty {
                        Text(entry.text).foregroundStyle(GlassTheme.secondaryText).textSelection(.enabled)
                    }
                }
                Spacer(minLength: 4)
                VStack(alignment: .trailing, spacing: 4) {
                    Text(Date(timeIntervalSince1970: Double(entry.timestamp) / 1000), style: .relative)
                        .font(GlassTheme.timestamp).foregroundStyle(GlassTheme.secondaryText)
                    Menu {
                        Button("Open App Window") { openAppWindow() }
                        Button(muted ? "Unmute App" : "Mute App") { context.setMuted(entry.packageName, to: !muted) }
                            .disabled(context.store.settings == nil || context.savingSettings)
                    } label: {
                        Label("Actions", systemImage: "ellipsis.circle").labelStyle(.iconOnly)
                    }
                    .menuStyle(.borderlessButton)
                    .fixedSize()
                }
            }

            if let code = entry.otpCode {
                HStack(spacing: 8) {
                    Text(code).font(GlassTheme.rowTitle.monospacedDigit())
                        .padding(.horizontal, 8).padding(.vertical, 4)
                        .background(GlassTheme.recessedWell, in: Capsule())
                    Button("Copy", systemImage: "document.on.document") {
                        copyToClipboard(code)
                        context.notice = "Code copied."
                    }
                }
            }
            if let replyID = entry.replyId {
                HStack {
                    TextField("Write a reply…", text: Binding(get: { context.replyDrafts[entry.id] },
                        set: { context.replyDrafts[entry.id] = $0 }))
                        .modifier(ReadingField())
                        .onSubmit { sendReply(replyID) }
                    Button(context.replyDrafts.isSending(entry.id) ? "Sending…" : "Reply", systemImage: "arrow.up") {
                        sendReply(replyID)
                    }
                        .disabled(!context.replyDrafts.canSend(entry.id))
                }
            }
            if let callID = entry.callId {
                Button(role: .destructive) {
                    declining = true
                    context.perform("Call declined.") {
                        defer { declining = false }
                        try await context.store.decline(id: callID)
                    }
                } label: {
                    Label(declining ? "Declining…" : "Decline Call", systemImage: "phone.down")
                        .foregroundStyle(GlassTheme.decline)
                }
                .disabled(declining)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .modifier(ReadingCard())
        .confirmationDialog("Choose an Android device", isPresented: $chooseDevice, titleVisibility: .visible) {
            ForEach(windowDevices) { device in
                Button(device.model ?? device.serial) { openAppWindow(on: device.serial) }
            }
        }
    }

    private func sendReply(_ id: String) {
        guard context.replyDrafts.canSend(entry.id) else { return }
        context.perform("Reply sent.") {
            try await context.replyDrafts.send(entry.id) { text in
                try await context.store.reply(id: id, text: text)
            }
        }
    }

    private func openAppWindow() {
        context.perform {
            try await context.store.refreshAppSharing()
            windowDevices = context.store.appSharingStatus?.devices.filter { $0.state == "device" } ?? []
            if windowDevices.isEmpty {
                context.section = .appWindows
                context.notice = "Connect an authorized Android device to open an app window."
            } else if windowDevices.count == 1, let device = windowDevices.first {
                try await openAppWindowRequest(on: device.serial)
            } else {
                chooseDevice = true
            }
        }
    }

    private func openAppWindow(on serial: String) {
        context.perform { try await openAppWindowRequest(on: serial) }
    }

    private func openAppWindowRequest(on serial: String) async throws {
        try await context.store.openAppWindow(serial: serial, packageName: entry.packageName, appName: entry.appName)
        context.notice = "Opening \(entry.appName)…"
    }
}
