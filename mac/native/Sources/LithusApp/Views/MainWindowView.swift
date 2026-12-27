import SwiftUI

struct MainWindowView: View {
    @Environment(AppContext.self) private var context

    var body: some View {
        VStack(spacing: 8) {
            deviceBridge
                .padding(.horizontal, 8)
            NavigationSplitView {
                sidebar.navigationSplitViewColumnWidth(min: 185, ideal: 215)
            } detail: {
                detail
            }
        }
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
                VStack(alignment: .leading, spacing: 16) {
                    switch context.section {
                    case .notifications: NotificationsView()
                    case .transfers: TransfersView()
                    case .appWindows: AppWindowsView()
                    case .pairing: PairingView()
                    case .settings: SettingsView()
                    }
                }
                .frame(maxWidth: 840, alignment: .leading)
                .padding(24)
                .frame(maxWidth: .infinity)
            }
            if let notice = context.notice {
                HStack {
                    Label(notice, systemImage: "checkmark.circle").lineLimit(2)
                    Spacer()
                    Button("Dismiss", systemImage: "xmark") { context.notice = nil }
                        .labelStyle(.iconOnly)
                        .buttonStyle(.borderless)
                }
                .font(GlassTheme.metadata)
                .padding(12)
                .background(GlassTheme.recessedWell)
            }
        }
        .background(GlassTheme.readingSurface)
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button("Open Web Dashboard", systemImage: "safari") { context.openDashboard() }
                    .help("Open Web Dashboard")
            }
        }
    }

    private var deviceBridge: some View {
        let devices = context.store.connectedDevices
        let connected = context.store.isConnected && !devices.isEmpty
        return HStack(spacing: 8) {
            Label(devices.first?.name ?? "Android phone", systemImage: "iphone")
                .font(GlassTheme.rowTitle)
                .lineLimit(1)
            if devices.count > 1 {
                Text("+\(devices.count - 1)").font(GlassTheme.metadata)
            }
            ConnectionBadge(connected: connected)
            if !context.store.isConnected && !devices.isEmpty {
                Text("Last seen").font(GlassTheme.metadata).foregroundStyle(GlassTheme.secondaryText)
            }
            Spacer()
            Menu("Device Actions", systemImage: "ellipsis.circle") {
                Button("Send File or Link", systemImage: "paperplane") { context.section = .transfers }
                Button("Send Clipboard", systemImage: "clipboard") {
                    context.perform("Clipboard sent.") { try await context.store.sendClipboard() }
                }
                Button("Pairing QR", systemImage: "qrcode") { context.section = .pairing }
                Button("App Windows", systemImage: "macwindow.on.rectangle") { context.section = .appWindows }
            }
            .fixedSize()
        }
        .padding(.horizontal, 12).padding(.vertical, 8)
        .modifier(GlassSurface(shape: RoundedRectangle(cornerRadius: GlassTheme.cardRadius)))
    }

    private var sidebar: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(spacing: 4) {
                LithusMarkShape().fill(GlassTheme.primaryText)
                    .frame(width: 28, height: 28).accessibilityHidden(true)
                Text("Lithus").font(GlassTheme.sectionTitle)
            }

            VStack(spacing: 5) {
                ForEach(AppSection.allCases) { section in
                    let selected = context.section == section
                    Button { context.section = section } label: {
                        let row = Label(section.rawValue, systemImage: section.icon)
                            .font(selected ? GlassTheme.rowTitle : GlassTheme.body)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.vertical, 8)
                            .padding(.horizontal, 8)
                            .contentShape(.rect)
                        if selected {
                            row.background(GlassTheme.recessedWell, in: .rect(cornerRadius: GlassTheme.fieldRadius))
                                .overlay {
                                    RoundedRectangle(cornerRadius: GlassTheme.fieldRadius)
                                        .strokeBorder(GlassTheme.focus)
                                        .allowsHitTesting(false)
                                }
                        } else {
                            row
                        }
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(selected ? .isSelected : [])
                }
            }
            Spacer()
            Text("ANDROID  /  MAC")
                .font(GlassTheme.metadata)
                .tracking(1.5)
                .foregroundStyle(GlassTheme.secondaryText)
                .padding(.horizontal, 8)
        }
        .padding(12)
        .modifier(GlassSurface(shape: RoundedRectangle(cornerRadius: GlassTheme.cardRadius)))
        .padding(8)
    }
}
