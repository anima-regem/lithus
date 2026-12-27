import LithusCore
import SwiftUI

enum NotificationFilter: String, CaseIterable {
    case all = "All", otps = "OTPs", messages = "Messages", calls = "Calls"

    var icon: String {
        switch self {
        case .all: return "bell"
        case .otps: return "key"
        case .messages: return "bubble"
        case .calls: return "phone"
        }
    }

    func includes(_ category: NotificationCategory) -> Bool {
        switch self {
        case .all: return true
        case .otps: return category == .otp
        case .calls: return category == .incomingCall || category == .missedCall
        case .messages: return category == .message
        }
    }
}

struct NotificationsView: View {
    @Environment(AppContext.self) private var context
    @State private var query = ""
    @State private var confirmClear = false
    @FocusState private var searchFocused: Bool

    private var entries: [FeedEntry] {
        let search = query.trimmingCharacters(in: .whitespacesAndNewlines)
        return context.store.notifications.filter { entry in
            context.notificationFilter.includes(entry.category) && (search.isEmpty ||
                [entry.appName, entry.title, entry.text, entry.packageName].contains {
                    $0.localizedCaseInsensitiveContains(search)
                })
        }
    }

    var body: some View {
        HStack {
            GlassSectionHeader(title: "Inbox", isPaneTitle: true)
            HStack(spacing: 8) {
                Image(systemName: "magnifyingglass").accessibilityHidden(true)
                TextField("Search inbox", text: $query)
                    .textFieldStyle(.plain)
                    .focused($searchFocused)
            }
            .font(GlassTheme.metadata)
            .foregroundStyle(GlassTheme.secondaryText)
            .padding(.horizontal, 12).padding(.vertical, 8)
            .modifier(GlassSurface(shape: Capsule()))
            .overlay {
                Capsule().strokeBorder(searchFocused ? GlassTheme.focus : GlassTheme.divider)
                    .allowsHitTesting(false)
            }
            .frame(width: 190)
        }
        .onChange(of: context.focusNotificationSearch, initial: true) { _, requested in
            guard requested else { return }
            searchFocused = true
            context.focusNotificationSearch = false
        }
        latestOTP
        let groups = Dictionary(grouping: entries) { Calendar.current.isDateInToday($0.date) }
        feedHeader(groups[true] == nil && groups[false] != nil ? "Earlier" : "Today")
        if entries.isEmpty {
            ContentUnavailableView(context.store.notifications.isEmpty ? "No notifications yet" : "No matching notifications",
                                   systemImage: "bell.slash",
                                   description: Text(context.store.notifications.isEmpty ?
                                                     "Pair your phone or send a test notification to get started." :
                                                     "Try a different search or filter."))
                .frame(maxWidth: .infinity)
        } else {
            LazyVStack(alignment: .leading, spacing: 0) {
                if let today = groups[true] { feedRows(today) }
                if let earlier = groups[false] {
                    if groups[true] != nil {
                        Text("Earlier").font(GlassTheme.metadata.weight(.semibold)).padding(.vertical, 8)
                    }
                    feedRows(earlier)
                }
            }
        }
    }

    private func feedHeader(_ title: String) -> some View {
        HStack(spacing: 4) {
            Text(title).font(GlassTheme.metadata.weight(.semibold)).accessibilityAddTraits(.isHeader)
            Spacer(minLength: 0)
            ForEach(NotificationFilter.allCases, id: \.self) { filter in
                let selected = context.notificationFilter == filter
                let button = Button(filter.rawValue) { context.notificationFilter = filter }
                    .accessibilityAddTraits(selected ? .isSelected : [])
                if selected {
                    button.buttonStyle(GlassPillButtonStyle(selected: true))
                } else {
                    button.buttonStyle(InactiveFilterButtonStyle())
                }
            }
            Menu {
                Button("Send Test OTP") { context.perform("Test OTP sent.") { try await context.store.sendTest(type: .otp) } }
                Button("Send Test Missed Call") {
                    context.perform("Test missed call sent.") { try await context.store.sendTest(type: .missedCall) }
                }
            } label: {
                Text("Send Test").font(GlassTheme.metadata.weight(.semibold)).modifier(GlassPill())
            }
            .menuStyle(.borderlessButton)
            .menuIndicator(.hidden)
            .fixedSize()
            Button("Clear Feed", systemImage: "trash", role: .destructive) { confirmClear = true }
                .labelStyle(.iconOnly)
                .help("Clear Feed")
                .buttonStyle(GlassPillButtonStyle())
                .disabled(context.store.notifications.isEmpty)
        }
        .confirmationDialog("Clear the notification feed?", isPresented: $confirmClear, titleVisibility: .visible) {
            Button("Clear Feed", role: .destructive) {
                context.perform("Feed cleared.") { try await context.store.clearNotifications() }
            }
        }
    }

    private func feedRows(_ entries: [FeedEntry]) -> some View {
        ForEach(entries) { entry in
            Rectangle().fill(GlassTheme.divider).frame(height: 1).accessibilityHidden(true)
            NotificationRow(entry: entry)
        }
    }

    private var latestOTP: some View {
        let entry = context.store.notifications.first { $0.otpCode != nil }
        return HStack(spacing: 12) {
            if let entry {
                AppIconView(packageName: entry.packageName, appName: entry.appName)
            }
            VStack(alignment: .leading, spacing: 4) {
                Text(entry.map { "\($0.appName) one-time code" } ?? "Latest OTP")
                    .font(GlassTheme.metadata.weight(.semibold))
                if let code = entry?.otpCode {
                    Text(code).font(GlassTheme.otp).textSelection(.enabled)
                    if let enabled = context.store.settings?.autoCopyOtp {
                        Label(enabled ? "Auto-copy on" : "Auto-copy off", systemImage: enabled ? "checkmark" : "minus")
                            .font(GlassTheme.metadata)
                            .foregroundStyle(GlassTheme.secondaryText)
                    }
                } else {
                    Text("No code received yet").foregroundStyle(GlassTheme.secondaryText)
                }
            }
            Spacer()
            if let code = entry?.otpCode {
                Button("Copy", systemImage: "document.on.document") {
                    copyToClipboard(code)
                    context.notice = "Code copied."
                }
                .buttonStyle(PrimaryCapsuleButtonStyle())
            }
        }
        .padding(16)
        .background(GlassTheme.recessedWell, in: .rect(cornerRadius: GlassTheme.cardRadius))
    }
}

private struct InactiveFilterButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        FilterLabel(label: configuration.label, isPressed: configuration.isPressed)
    }

    private struct FilterLabel: View {
        @State private var isHovered = false
        let label: ButtonStyleConfiguration.Label
        let isPressed: Bool

        var body: some View {
            label
                .font(GlassTheme.metadata.weight(.semibold))
                .foregroundStyle(GlassTheme.secondaryText)
                .padding(.horizontal, 10).padding(.vertical, 6)
                .background(GlassTheme.recessedWell.opacity(isPressed ? 1 : isHovered ? 0.55 : 0), in: Capsule())
                .contentShape(.capsule)
                .onHover { isHovered = $0 }
        }
    }
}

private extension FeedEntry {
    var date: Date { Date(timeIntervalSince1970: Double(timestamp) / 1000) }
}

private struct NotificationRow: View {
    @Environment(AppContext.self) private var context
    @State private var declining = false
    @State private var windowDevices: [AdbDevice] = []
    @State private var chooseDevice = false
    let entry: FeedEntry

    private var muted: Bool { context.store.settings?.mutedApps.contains(entry.packageName) ?? entry.muted }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 8) {
                AppIconView(packageName: entry.packageName, appName: entry.appName)
                VStack(alignment: .leading, spacing: 2) {
                    Text(entry.title.isEmpty ? entry.appName : entry.title)
                        .font(GlassTheme.rowTitle)
                    if !entry.text.isEmpty {
                        Text(entry.text).font(GlassTheme.metadata)
                            .foregroundStyle(GlassTheme.secondaryText).textSelection(.enabled)
                    }
                }
                Spacer(minLength: 4)
                Text(entry.date, style: .time)
                    .font(GlassTheme.timestamp).foregroundStyle(GlassTheme.secondaryText)
                if let callID = entry.callId {
                    Button(declining ? "Declining…" : "Decline", role: .destructive) {
                        declining = true
                        context.perform("Call declined.") {
                            defer { declining = false }
                            try await context.store.decline(id: callID)
                        }
                    }
                    .buttonStyle(DeclineCapsuleButtonStyle())
                    .disabled(declining)
                }
                if let code = entry.otpCode {
                    Button("Copy", systemImage: "document.on.document") {
                        copyToClipboard(code)
                        context.notice = "Code copied."
                    }
                    .buttonStyle(GlassPillButtonStyle())
                }
                Menu {
                    Button("Open App Window") { openAppWindow() }
                    Button(muted ? "Unmute App" : "Mute App") { context.setMuted(entry.packageName, to: !muted) }
                        .disabled(context.store.settings == nil || context.savingSettings)
                } label: {
                    Label("Actions from \(entry.appName)", systemImage: "ellipsis").labelStyle(.iconOnly)
                }
                .menuStyle(.borderlessButton)
                .menuIndicator(.hidden)
                .fixedSize()
            }
            if let replyID = entry.replyId {
                HStack {
                    TextField("Write a reply…", text: Binding(get: { context.replyDrafts[entry.id] },
                        set: { context.replyDrafts[entry.id] = $0 }))
                        .modifier(ReadingField(recessed: true))
                        .onSubmit { sendReply(replyID) }
                    Button(context.replyDrafts.isSending(entry.id) ? "Sending…" : "Send") {
                        sendReply(replyID)
                    }
                    .buttonStyle(GlassPillButtonStyle())
                    .disabled(!context.replyDrafts.canSend(entry.id))
                }
                .padding(.leading, 32)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, 8)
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
