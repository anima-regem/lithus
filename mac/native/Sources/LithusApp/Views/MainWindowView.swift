import LithusCore
import SwiftUI

struct MainWindowView: View {
    @Environment(AppContext.self) private var context

    var body: some View {
        VStack(spacing: 8) {
            deviceBridge
            HStack(spacing: 8) {
                sidebar.frame(width: 182)
                detail
            }
        }
        .padding(8)
        .font(GlassTheme.body)
        .foregroundStyle(GlassTheme.primaryText)
        .background(GlassTheme.canvas.ignoresSafeArea())
        .alert("Lithus", isPresented: Binding(get: { context.error != nil }, set: { if !$0 { context.error = nil } })) {
            Button("OK", role: .cancel) { context.error = nil }
        } message: {
            Text(context.error ?? "")
        }
    }

    private var detail: some View {
        VStack(spacing: 0) {
            if let error = context.store.connectionError {
                Label(error, systemImage: "exclamationmark.triangle").font(GlassTheme.metadata)
                    .foregroundStyle(GlassTheme.secondaryText)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding([.horizontal, .top], 16)
            }
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    switch context.section {
                    case .notifications: NotificationsView()
                    case .transfers: TransfersView()
                    case .appWindows: AppWindowsView()
                    case .battery: BatteryView()
                    case .pairing: PairingView()
                    case .settings: SettingsView()
                    }
                }
                .frame(maxWidth: 840, alignment: .leading)
                .padding(16)
                .frame(maxWidth: .infinity)
            }
            if let notice = context.notice {
                HStack {
                    Label(notice, systemImage: "checkmark.circle").lineLimit(2)
                    Spacer()
                    Button("Dismiss", systemImage: "xmark") { context.notice = nil }
                        .labelStyle(.iconOnly)
                        .buttonStyle(GlassPillButtonStyle())
                }
                .font(GlassTheme.metadata)
                .padding(12)
                .background(GlassTheme.recessedWell)
            }
        }
        .background(GlassTheme.readingSurface, in: .rect(cornerRadius: GlassTheme.cardRadius))
        .clipShape(.rect(cornerRadius: GlassTheme.cardRadius))
    }

    private var phoneLabels: ConnectedPhoneLabels { ConnectedPhoneLabels(devices: context.store.connectedDevices) }
    private var connected: Bool { context.store.isConnected && !context.store.connectedDevices.isEmpty }

    private var phoneName: some View {
        let labels = phoneLabels
        return HStack(spacing: 4) {
            Text(labels.name)
            if let additional = labels.additional {
                Text(additional).fixedSize()
            }
        }
        .font(GlassTheme.rowTitle)
        .accessibilityElement(children: .combine)
    }

    private var deviceBridge: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 8) {
                bridgeStatus
                Spacer(minLength: 8)
                bridgeActions
            }
            VStack(alignment: .leading, spacing: 8) {
                bridgeStatus
                bridgeActions
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 12).padding(.vertical, 8)
        .modifier(GlassSurface(shape: RoundedRectangle(cornerRadius: GlassTheme.cardRadius)))
    }

    private var bridgeStatus: some View {
        HStack(spacing: 6) {
            Label {
                phoneName.lineLimit(1)
            } icon: {
                Image(systemName: "iphone")
            }
            Circle()
                .fill(connected ? GlassTheme.connected : GlassTheme.secondaryText)
                .frame(width: 6, height: 6)
                .accessibilityHidden(true)
            Text(connected ? "Connected on Wi-Fi" : "Waiting for phone")
                .font(GlassTheme.metadata)
                .foregroundStyle(GlassTheme.secondaryText)
        }
    }

    private var bridgeActions: some View {
        HStack(spacing: 5) {
            Text(phoneLabels.sendTitle).font(GlassTheme.metadata).foregroundStyle(GlassTheme.secondaryText)
            Button("File", systemImage: "doc") { openTransfer(.file) }
            Button("Link", systemImage: "link") { openTransfer(.link) }
            Button("Clipboard", systemImage: "clipboard") {
                context.perform("Clipboard sent.") { try await context.store.sendClipboard() }
            }
            Button("Pairing QR") { context.section = .pairing }
            Button("App windows") { context.section = .appWindows }
        }
        .fixedSize()
        .buttonStyle(GlassPillButtonStyle())
    }

    private func openTransfer(_ action: TransferAction) {
        context.section = .transfers
        context.transferAction = action
    }

    private var sidebar: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(alignment: .top, spacing: 6) {
                Image(systemName: "iphone").accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    phoneName.lineLimit(2)
                    Text(connected ? "Linked to this Mac" : "Not linked")
                        .font(GlassTheme.metadata).foregroundStyle(GlassTheme.secondaryText)
                }
                Spacer(minLength: 0)
                LithusMarkShape().fill(GlassTheme.primaryText)
                    .frame(width: 16, height: 16).accessibilityHidden(true)
            }

            VStack(alignment: .leading, spacing: 4) {
                sidebarHeading("Activity")
                ForEach(NotificationFilter.allCases, id: \.self) { filter in
                    sidebarRow(filter.rawValue, icon: filter.icon,
                               selected: context.section == .notifications && context.notificationFilter == filter) {
                        context.notificationFilter = filter
                        context.section = .notifications
                    }
                }
            }
            VStack(alignment: .leading, spacing: 4) {
                sidebarHeading("Phone apps")
                sectionRow(.appWindows, title: "App windows")
                sectionRow(.battery)
                sectionRow(.transfers)
                Button("Show pairing QR", systemImage: "qrcode") { context.section = .pairing }
                    .buttonStyle(GlassPillButtonStyle(selected: context.section == .pairing))
                    .accessibilityAddTraits(context.section == .pairing ? .isSelected : [])
            }
            Spacer()
            sectionRow(.settings)
        }
        .padding(12)
        .modifier(GlassSurface(shape: RoundedRectangle(cornerRadius: GlassTheme.cardRadius)))
    }

    private func sidebarHeading(_ title: String) -> some View {
        Text(title).font(GlassTheme.metadata.weight(.semibold))
            .foregroundStyle(GlassTheme.secondaryText).accessibilityAddTraits(.isHeader)
    }

    private func sectionRow(_ section: AppSection, title: String? = nil) -> some View {
        sidebarRow(title ?? section.rawValue, icon: section.icon, selected: context.section == section) {
            context.section = section
        }
    }

    @ViewBuilder
    private func sidebarRow(_ title: String, icon: String, selected: Bool, action: @escaping () -> Void) -> some View {
        let row = Button(action: action) {
            Label(title, systemImage: icon).font(GlassTheme.metadata)
                .frame(maxWidth: .infinity, minHeight: 26, alignment: .leading)
                .contentShape(.rect)
        }
        .accessibilityAddTraits(selected ? .isSelected : [])
        if selected {
            row.buttonStyle(GlassPillButtonStyle(selected: true))
        } else {
            row.buttonStyle(.plain).padding(.horizontal, 10)
        }
    }
}

struct ConnectedPhoneLabels {
    let devices: [ConnectedDevice]

    var name: String { devices.first?.name ?? String(localized: "No phone connected") }
    var additional: String? { devices.count > 1 ? "+\(devices.count - 1)" : nil }
    var sendTitle: String {
        devices.count > 1 ? String(localized: "Send to \(devices.count) phones") : String(localized: "Send to phone")
    }
}
