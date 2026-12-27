import LithusCore
import SwiftUI

struct AppWindowsView: View {
    @Environment(AppContext.self) private var context
    @State private var selectedSerial: String?
    @State private var query = ""
    @State private var checking = false
    @State private var showWireless = false

    private var availableDevices: [AdbDevice] {
        context.store.appSharingStatus?.devices.filter { $0.state == "device" } ?? []
    }

    private var appListSerial: String? {
        context.store.appSharingStatus?.supportsAppWindows == true ? selectedSerial : nil
    }

    private var apps: [AndroidApp] {
        let search = query.trimmingCharacters(in: .whitespacesAndNewlines)
        return search.isEmpty ? context.store.apps : context.store.apps.filter {
            $0.label.localizedCaseInsensitiveContains(search) || $0.packageName.localizedCaseInsensitiveContains(search)
        }
    }

    var body: some View {
        GlassSectionHeader(title: "App Windows", subtitle: "Mirror your phone or open individual Android apps in macOS windows.", isPaneTitle: true)
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                GlassSectionHeader(title: "Android Device")
                Button("Wireless Debugging…", systemImage: "wifi") { showWireless = true }
                Button(checking ? "Checking…" : "Check Phone", systemImage: "arrow.clockwise", action: checkPhone)
                    .disabled(checking)
            }
            if let status = context.store.appSharingStatus {
                HStack {
                    availability("ADB", available: status.adbAvailable)
                    availability(status.scrcpyVersion.map { "scrcpy \($0)" } ?? "scrcpy", available: status.scrcpyAvailable)
                }
                if availableDevices.isEmpty {
                    Text("No authorized devices. Enable wireless debugging or connect your phone with USB.")
                        .foregroundStyle(GlassTheme.secondaryText)
                    ForEach(status.devices) { device in
                        Text("\(device.model ?? device.serial) · \(device.state)")
                            .font(GlassTheme.metadata).foregroundStyle(GlassTheme.secondaryText)
                    }
                } else {
                    HStack {
                        Picker("Device", selection: $selectedSerial) {
                            Text("Choose a device").tag(nil as String?)
                            ForEach(availableDevices) { device in
                                Text(device.model?.replacingOccurrences(of: "_", with: " ") ?? device.serial)
                                    .tag(Optional(device.serial))
                            }
                        }
                        Button("Mirror Phone Screen", systemImage: "iphone") {
                            open(nil)
                        }
                        .disabled(selectedSerial == nil || !status.scrcpyAvailable)
                    }
                }
            } else {
                Text("Check Phone to discover connected Android devices and mirroring tools.").foregroundStyle(GlassTheme.secondaryText)
            }
        }
        .buttonStyle(GlassPillButtonStyle())
        .modifier(ReadingCard())

        VStack(alignment: .leading, spacing: 12) {
            GlassSectionHeader(title: "Android Apps")
            if let status = context.store.appSharingStatus, !status.supportsAppWindows {
                Text("Individual app windows require scrcpy 3.0 or newer.").foregroundStyle(GlassTheme.secondaryText)
            } else if selectedSerial != nil {
                TextField("Search Android apps", text: $query).modifier(ReadingField())
                if apps.isEmpty {
                    Text(context.store.apps.isEmpty ? "No apps to show." : "No matching apps.").foregroundStyle(GlassTheme.secondaryText)
                } else {
                    LazyVStack(alignment: .leading, spacing: 10) {
                        ForEach(apps) { app in
                            HStack {
                                AppIconView(packageName: app.packageName, appName: app.label)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(app.label).font(GlassTheme.rowTitle)
                                    Text(app.packageName).font(GlassTheme.metadata).foregroundStyle(GlassTheme.secondaryText)
                                }
                                Spacer()
                                Button("Open in Window") { open(app) }
                            }
                        }
                    }
                }
            } else {
                Text("Select a device to see its apps.").foregroundStyle(GlassTheme.secondaryText)
            }
        }
        .buttonStyle(GlassPillButtonStyle())
        .modifier(ReadingCard())

        VStack(alignment: .leading, spacing: 12) {
            GlassSectionHeader(title: "Open Windows")
            if context.store.appWindows.isEmpty {
                Text("No open windows.").foregroundStyle(GlassTheme.secondaryText)
            } else {
                ForEach(context.store.appWindows) { window in
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(window.appName)
                            Text(window.serial).font(GlassTheme.metadata).foregroundStyle(GlassTheme.secondaryText)
                        }
                        Spacer()
                        Button("Close") {
                            context.perform("Window closed.") { try await context.store.closeAppWindow(id: window.id) }
                        }
                    }
                }
            }
        }
        .buttonStyle(GlassPillButtonStyle())
        .modifier(ReadingCard())
        .onAppear { selectAvailableDevice() }
        .task(id: appListSerial) {
            do {
                try await context.store.loadApps(serial: appListSerial)
            } catch {
                if !Task.isCancelled { context.error = error.localizedDescription }
            }
        }
        .sheet(isPresented: $showWireless) {
            WirelessDebuggingSheet(onConnect: checkPhone)
        }
    }

    private func availability(_ title: String, available: Bool) -> some View {
        Label(available ? title : "\(title) unavailable", systemImage: available ? "checkmark.circle" : "xmark.circle")
            .font(GlassTheme.metadata)
            .modifier(GlassPill())
    }

    private func checkPhone() {
        guard !checking else { return }
        checking = true
        context.perform {
            defer { checking = false }
            let previous = appListSerial
            try await context.store.refreshAppSharing()
            selectAvailableDevice()
            if previous == appListSerial, let appListSerial {
                try await context.store.loadApps(serial: appListSerial)
            }
        }
    }

    private func selectAvailableDevice() {
        if let selectedSerial, availableDevices.contains(where: { $0.serial == selectedSerial }) { return }
        selectedSerial = availableDevices.first?.serial
    }

    private func open(_ app: AndroidApp?) {
        guard let selectedSerial else { return }
        context.perform("Opening \(app?.label ?? "phone screen")…") {
            try await context.store.openAppWindow(serial: selectedSerial, packageName: app?.packageName, appName: app?.label)
        }
    }
}

private struct WirelessDebuggingSheet: View {
    @Environment(AppContext.self) private var context
    @Environment(\.dismiss) private var dismiss
    @State private var mode: Mode = .pair
    @State private var pairAddress = ""
    @State private var connectAddress = ""
    @State private var code = ""
    @State private var busy = false
    @State private var feedback: String?
    let onConnect: () -> Void

    private enum Mode: String, CaseIterable { case pair = "Pair", connect = "Connect" }
    private var address: String {
        (mode == .pair ? pairAddress : connectAddress).trimmingCharacters(in: .whitespacesAndNewlines)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            GlassSectionHeader(title: "Wireless Debugging")
            Picker("Step", selection: $mode) {
                ForEach(Mode.allCases, id: \.self) { Text($0.rawValue).tag($0) }
            }
            .pickerStyle(.segmented)
            .disabled(busy)
            if mode == .pair {
                Text("On Android, choose “Pair device with pairing code” and enter the IP address, port, and code shown.")
                TextField("Pairing address (IP:port)", text: $pairAddress).modifier(ReadingField())
                TextField("Pairing code", text: $code).modifier(ReadingField())
            } else {
                Text("Enter the IP address and port on the Wireless debugging screen. This can differ from the pairing port.")
                TextField("Connecting address (IP:port)", text: $connectAddress).modifier(ReadingField())
            }
            if let feedback {
                Text(feedback).font(GlassTheme.metadata).foregroundStyle(GlassTheme.secondaryText).textSelection(.enabled)
            }
            HStack {
                Spacer()
                Button("Done") { dismiss() }
                    .buttonStyle(GlassPillButtonStyle())
                    .keyboardShortcut(.cancelAction).disabled(busy)
                Button(busy ? "Working…" : mode.rawValue, action: submit)
                    .buttonStyle(PrimaryCapsuleButtonStyle())
                    .keyboardShortcut(.defaultAction)
                    .disabled(busy || address.isEmpty || (mode == .pair && code.isEmpty))
            }
        }
        .font(GlassTheme.body)
        .foregroundStyle(GlassTheme.primaryText)
        .padding(24)
        .frame(width: 440)
        .background(GlassTheme.readingSurface)
    }

    private func submit() {
        let address = address
        let mode = mode
        let code = code.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !busy, !address.isEmpty else { return }
        busy = true
        feedback = nil
        Task {
            defer { busy = false }
            do {
                if mode == .pair {
                    feedback = try await context.store.pairWireless(hostPort: address, code: code)
                    self.code = ""
                    self.mode = .connect
                } else {
                    context.notice = try await context.store.connectWireless(hostPort: address)
                    dismiss()
                    onConnect()
                }
            } catch {
                feedback = error.localizedDescription
            }
        }
    }
}
