import LithusCore
import SwiftUI

struct BatteryView: View {
    @Environment(AppContext.self) private var context
    @State private var selectedSerial: String?
    @State private var busy = false
    @State private var showWireless = false
    @State private var confirmStart = false

    private var status: BatteryStatusResponse? { context.store.batteryStatus }
    private var devices: [AdbDevice] { status?.devices.filter { $0.state == "device" } ?? [] }
    private var selectedDevice: AdbDevice? { devices.first { $0.serial == selectedSerial } }

    var body: some View {
        GlassSectionHeader(
            title: "Battery",
            subtitle: "Measure how much of your Android battery Lithus uses on a typical day.",
            isPaneTitle: true
        )
        VStack(alignment: .leading, spacing: 12) {
            GlassSectionHeader(title: "Android Device")
            HStack {
                Button("Check Phone", systemImage: "arrow.clockwise", action: checkPhone)
                Button("Wireless Debugging…", systemImage: "wifi") { showWireless = true }
                if let status {
                    Label(status.adbAvailable ? "ADB ready" : "ADB unavailable",
                          systemImage: status.adbAvailable ? "checkmark.circle" : "xmark.circle")
                        .font(GlassTheme.metadata)
                        .modifier(GlassPill())
                }
            }
            .disabled(busy)
            if !devices.isEmpty {
                Picker("Device", selection: $selectedSerial) {
                    Text("Choose a device").tag(nil as String?)
                    ForEach(devices) { device in
                        Text(deviceLabel(device))
                            .tag(Optional(device.serial))
                    }
                }
                .disabled(busy)
            } else if let status, status.adbAvailable {
                Text("No authorized devices. Connect your phone by USB or wireless debugging and authorize this Mac.")
                    .foregroundStyle(GlassTheme.secondaryText)
                ForEach(status.devices) { device in
                    Text("\(device.model ?? device.serial) · \(device.state)")
                        .font(GlassTheme.metadata)
                        .foregroundStyle(GlassTheme.secondaryText)
                }
            } else if status != nil {
                Text("ADB is needed to read Android’s battery stats.")
                    .foregroundStyle(GlassTheme.secondaryText)
            }
        }
        .buttonStyle(GlassPillButtonStyle())
        .modifier(ReadingCard())
        .onAppear(perform: checkPhone)
        .sheet(isPresented: $showWireless) { WirelessDebuggingSheet(onConnect: checkPhone) }

        VStack(alignment: .leading, spacing: 12) {
            GlassSectionHeader(title: "Measurement")
            if let session = status?.session {
                LabeledContent("Started", value: date(session.startedAt))
                LabeledContent("Device", value: session.serial)
                Text("Unplug the phone and use it normally without charging it. Aim for a full day. You can reconnect and read the result as often as you like without ending the measurement.")
                    .foregroundStyle(GlassTheme.secondaryText)
                HStack {
                    Button("Read Result", systemImage: "battery.100percent") {
                        let serial = selectedSerial
                        perform { try await context.store.measureBattery(serial: serial) }
                    }
                    .buttonStyle(PrimaryCapsuleButtonStyle())
                    .disabled(status?.adbAvailable != true)
                    Button("Cancel") {
                        perform { try await context.store.cancelBatteryMeasurement() }
                    }
                    .buttonStyle(GlassPillButtonStyle())
                }
            } else {
                Text("Connect an authorized phone to start. This resets Android’s battery stats, not your Lithus pairing or settings.")
                    .foregroundStyle(GlassTheme.secondaryText)
                Button("Start Measurement", systemImage: "play") { confirmStart = true }
                    .buttonStyle(PrimaryCapsuleButtonStyle())
                    .disabled(selectedDevice == nil || status?.adbAvailable != true)
            }
            if busy {
                ProgressView().controlSize(.small).accessibilityLabel("Working")
            }
        }
        .disabled(busy)
        .modifier(ReadingCard())
        .confirmationDialog("Reset Android battery stats and start?", isPresented: $confirmStart, titleVisibility: .visible,
                            presenting: selectedDevice) { device in
            Button("Start Measurement", role: .destructive) {
                perform { try await context.store.startBatteryMeasurement(serial: device.serial) }
            }
        } message: { device in
            Text("Android’s existing battery history on \(deviceLabel(device)) will be cleared. Your Lithus pairing and settings will not change.")
        }

        if let result = status?.lastResult {
            resultCard(result)
        }
    }

    private func deviceLabel(_ device: AdbDevice) -> String {
        guard let model = device.model else { return device.serial }
        return "\(model.replacingOccurrences(of: "_", with: " ")) (\(device.serial))"
    }

    private func resultCard(_ result: BatteryMeasurementResult) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            GlassSectionHeader(title: "Latest Result")
            if let resetAt = result.statsResetAtMs {
                Label("Android reset its battery stats on \(date(resetAt)). The reading only covers time since that reset and leaves out earlier activity.",
                      systemImage: "exclamationmark.triangle")
                    .foregroundStyle(GlassTheme.secondaryText)
            }
            if let rate = result.dailyRateLabel {
                Text(rate)
                    .font(GlassTheme.paneTitle.monospacedDigit())
                if result.statsResetAtMs == nil, let meetsGoal = result.meetsGoal {
                    Label(meetsGoal ? "Within goal · ≤ 0.5% / 24h" : "Above goal · ≤ 0.5% / 24h",
                          systemImage: meetsGoal ? "checkmark.circle" : "exclamationmark.circle")
                        .font(GlassTheme.metadata)
                        .modifier(GlassPill())
                }
                Text("Android estimates app usage. The daily rate scales the recorded time on battery to 24 hours.")
                    .foregroundStyle(GlassTheme.secondaryText)
            } else {
                Label(statusTitle(result.status), systemImage: "exclamationmark.circle")
                    .font(GlassTheme.metadata)
                    .modifier(GlassPill())
                Text(result.reason ?? "A daily rate could not be calculated.")
                    .foregroundStyle(GlassTheme.secondaryText)
                if result.status == .tooShort {
                    LabeledContent("Minimum time on battery", value: duration(result.minDurationMs))
                }
            }
            if let powered = result.timeOnExternalPowerMs, powered > 0 {
                Label("Android recorded \(duration(powered)) on external power. Plugged-in time is excluded from the daily rate, but plugged-in activity can still add to Android’s estimated mAh.",
                      systemImage: "powerplug")
                    .foregroundStyle(GlassTheme.secondaryText)
            }
            Divider()
            LabeledContent("Estimated use", value: result.estimatedMah.map { "\($0.formatted(.number.precision(.significantDigits(1...10)))) mAh" } ?? "Not reported")
            LabeledContent("Battery capacity", value: result.capacityMah.map { "\($0.formatted()) mAh" } ?? "Not reported")
            LabeledContent("Time on battery", value: result.timeOnBatteryMs.map(duration) ?? "Not reported")
            LabeledContent("App UID", value: result.uid ?? "Not reported")
            LabeledContent("Measured", value: date(result.measuredAt))
        }
        .modifier(ReadingCard())
    }

    private func date(_ milliseconds: Int64) -> String {
        Date(timeIntervalSince1970: Double(milliseconds) / 1000).formatted(date: .abbreviated, time: .shortened)
    }

    private func duration(_ milliseconds: Int64) -> String {
        let interval = Duration.milliseconds(milliseconds)
        return interval.formatted(.units(allowed: [.days, .hours, .minutes, .seconds, .milliseconds], width: .abbreviated))
    }

    private func statusTitle(_ status: BatteryMeasurementResult.Status) -> String {
        switch status {
        case .ok, .missingData: "Missing data"
        case .tooShort: "Short measurement"
        case .reset: "Stats reset"
        case .missingApp: "App not installed"
        }
    }

    private func checkPhone() {
        perform {
            try await context.store.refreshBatteryStatus()
            if !devices.contains(where: { $0.serial == selectedSerial }) {
                selectedSerial = devices.first(where: { $0.serial == status?.session?.serial })?.serial
                    ?? (devices.count == 1 ? devices.first?.serial : nil)
            }
        }
    }

    private func perform(_ action: @escaping @MainActor () async throws -> Void) {
        guard !busy else { return }
        busy = true
        context.perform {
            defer { busy = false }
            try await action()
        }
    }
}
