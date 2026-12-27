import AppKit
import SwiftUI
import UniformTypeIdentifiers

struct TransfersView: View {
    @Environment(AppContext.self) private var context
    @State private var link = ""
    @State private var dropHighlighted = false
    @State private var fileSending = false
    @FocusState private var linkFocused: Bool

    var body: some View {
        GlassSectionHeader(title: "Transfers", subtitle: "Send files, links, and clipboard text between your devices.", isPaneTitle: true)
        VStack(alignment: .leading, spacing: 12) {
            GlassSectionHeader(title: "Files")
            VStack(spacing: 8) {
                Image(systemName: "arrow.down.document").font(.system(size: 27)).foregroundStyle(GlassTheme.secondaryText)
                Text(fileSending ? "Sending files…" : "Drop files here").font(GlassTheme.rowTitle)
                Button("Choose File…", action: chooseFile)
                    .buttonStyle(PrimaryCapsuleButtonStyle())
                    .disabled(fileSending)
            }
            .frame(maxWidth: .infinity, minHeight: 110)
            .background(dropHighlighted ? GlassTheme.focus.opacity(0.17) : Color.clear, in: .rect(cornerRadius: 12))
            .overlay {
                RoundedRectangle(cornerRadius: 12)
                    .strokeBorder(GlassTheme.focus, style: StrokeStyle(lineWidth: 1, dash: [5, 5]))
                    .allowsHitTesting(false)
            }
            .onDrop(of: [.fileURL], isTargeted: $dropHighlighted, perform: handleDrop)
        }
        .modifier(ReadingCard())

        VStack(alignment: .leading, spacing: 12) {
            GlassSectionHeader(title: "Link and clipboard")
            HStack {
                TextField("Paste an https:// link", text: $link).onSubmit(sendLink)
                    .accessibilityLabel("Link")
                    .modifier(ReadingField(focus: $linkFocused))
                Button("Send Link", action: sendLink).disabled(trimmedLink.isEmpty)
            }
            HStack {
                Button("Send Clipboard", systemImage: "clipboard") {
                    context.perform("Clipboard sent.") { try await context.store.sendClipboard() }
                }
                Spacer()
                Toggle("Auto-send Clipboard", isOn: Binding(get: { context.store.settings?.autoSendClipboard ?? false },
                    set: { context.setSetting(\.autoSendClipboard, to: $0) }))
                    .disabled(context.store.settings == nil || context.savingSettings)
            }
        }
        .buttonStyle(GlassPillButtonStyle())
        .modifier(ReadingCard())
        .onChange(of: context.transferAction, initial: true) { _, action in
            guard let action else { return }
            context.transferAction = nil
            switch action {
            case .file: if !fileSending { chooseFile() }
            case .link: linkFocused = true
            }
        }

        VStack(alignment: .leading, spacing: 12) {
            GlassSectionHeader(title: "Recent Received")
            if context.store.receivedItems.isEmpty {
                Text("Nothing received yet.").foregroundStyle(GlassTheme.secondaryText)
            } else {
                ForEach(context.store.receivedItems) { item in
                    VStack(alignment: .leading, spacing: 4) {
                        HStack {
                            Text(item.title).font(GlassTheme.rowTitle)
                            Spacer()
                            Text(item.timestamp, style: .relative).font(GlassTheme.timestamp).foregroundStyle(GlassTheme.secondaryText)
                        }
                        Text(item.text).foregroundStyle(GlassTheme.secondaryText).textSelection(.enabled)
                    }
                }
            }
        }
        .modifier(ReadingCard())
    }

    private var trimmedLink: String { link.trimmingCharacters(in: .whitespacesAndNewlines) }

    private func sendLink() {
        let value = trimmedLink
        guard !value.isEmpty else { return }
        context.perform("Link sent.") {
            try await context.store.sendLink(url: value)
            if trimmedLink == value { link = "" }
        }
    }

    private func chooseFile() {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = true
        panel.begin { response in
            if response == .OK { sendFiles(panel.urls) }
        }
    }

    private func handleDrop(_ providers: [NSItemProvider]) -> Bool {
        let files = providers.filter { $0.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) }
        guard !files.isEmpty, !fileSending else { return false }
        fileSending = true
        let loads = AsyncStream<(Int, Result<URL, Error>)> { continuation in
            let group = DispatchGroup()
            for (index, provider) in files.enumerated() {
                group.enter()
                provider.loadItem(forTypeIdentifier: UTType.fileURL.identifier, options: nil) { item, error in
                    let url = Result { try Self.droppedFileURL(item, error: error) }
                    continuation.yield((index, url))
                    group.leave()
                }
            }
            group.notify(queue: .main) { continuation.finish() }
        }
        context.perform {
            defer { fileSending = false }
            var urls: [(Int, Result<URL, Error>)] = []
            for await result in loads { urls.append(result) }
            try Task.checkCancellation()
            for (_, result) in urls.sorted(by: { $0.0 < $1.0 }) {
                try await context.store.sendFile(url: result.get())
            }
            context.notice = files.count == 1 ? "File sent." : "\(files.count) files sent."
        }
        return true
    }

    nonisolated static func droppedFileURL(_ item: NSSecureCoding?, error: Error?) throws -> URL {
        if let error { throw error }
        let url = (item as? URL) ?? (item as? Data).flatMap { URL(dataRepresentation: $0, relativeTo: nil) }
        guard let url, url.isFileURL else { throw CocoaError(.fileReadInvalidFileName) }
        return url
    }

    private func sendFiles(_ urls: [URL]) {
        guard !urls.isEmpty, !fileSending else { return }
        fileSending = true
        context.perform {
            defer { fileSending = false }
            for url in urls { try await context.store.sendFile(url: url) }
            context.notice = urls.count == 1 ? "File sent." : "\(urls.count) files sent."
        }
    }
}
