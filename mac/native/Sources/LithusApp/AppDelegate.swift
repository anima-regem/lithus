import AppKit
import SwiftUI

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    private let context = AppContext()
    private var window: NSWindow?
    private var statusItem: NSStatusItem?
    private let popover = NSPopover()

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.mainMenu = makeMenu()
        setupWindow()
        setupStatusItem()
        context.showWindow = { [weak self] in self?.showMainWindow() }
        context.notifications.onOpen = context.showWindow
        context.notifications.onError = { [weak self] in self?.context.error = $0 }
        context.relay.onFailure = { [weak self] in self?.context.error = $0 }
        context.store.onNewUnmutedNotification = { [weak self] entry in
            guard let self else { return }
            let soundEnabled = self.context.store.settings?.soundEnabled ?? true
            self.context.notifications.deliver(entry, soundEnabled: soundEnabled)
        }
        context.store.onIconUpdated = { [weak self] packageName in
            self?.context.notifications.refreshIcon(for: packageName)
        }
        context.store.onActionClosed = { [weak self] id in
            self?.context.notifications.closeAction(id)
        }
        context.store.onReceivedTransfer = { [weak self] item in
            guard let self else { return }
            let soundEnabled = self.context.store.settings?.soundEnabled ?? true
            Task { await self.context.notifications.deliverTransfer(item, soundEnabled: soundEnabled) }
        }
        do {
            try context.relay.start()
        } catch {
            context.error = "Could not start the Lithus relay: \(error.localizedDescription)"
        }
        context.store.start()
        showMainWindow()
        context.perform {
            await self.context.notifications.refreshAuthorization()
            if self.context.notifications.authorizationStatus == .notDetermined {
                try await self.context.notifications.requestAuthorization()
            }
        }
    }

    func applicationDidBecomeActive(_ notification: Notification) {
        Task { await context.notifications.refreshAuthorization() }
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        showMainWindow()
        return false
    }

    func applicationWillTerminate(_ notification: Notification) {
        context.store.stop()
        context.store.iconCache.cleanup()
        context.relay.stop()
    }

    private func setupWindow() {
        let initialSize = NSSize(width: 1020, height: 700)
        let window = NSWindow(contentRect: NSRect(origin: .zero, size: initialSize),
                              styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
                              backing: .buffered, defer: false)
        window.title = "Lithus"
        window.titlebarAppearsTransparent = true
        window.isReleasedWhenClosed = false
        window.minSize = NSSize(width: 740, height: 480)
        window.contentViewController = NSHostingController(rootView: MainWindowView().environment(context))
        window.setContentSize(initialSize)
        window.center()
        self.window = window
    }

    private func setupStatusItem() {
        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        item.button?.image = LithusMarkImage.template()
        item.button?.target = self
        item.button?.action = #selector(togglePopover(_:))
        statusItem = item
        popover.behavior = .transient
        popover.contentSize = NSSize(width: 340, height: 420)
        popover.contentViewController = NSHostingController(rootView: MenuBarPopoverView().environment(context))
    }

    private func makeMenu() -> NSMenu {
        let bar = NSMenu()
        let app = NSMenu(title: "Lithus")
        app.addItem(withTitle: "Settings…", action: #selector(openSettings(_:)), keyEquivalent: ",").target = self
        app.addItem(.separator())
        app.addItem(withTitle: "View Logs", action: #selector(viewLogs(_:)), keyEquivalent: "").target = self
        app.addItem(withTitle: "Open Web Dashboard", action: #selector(openDashboard(_:)), keyEquivalent: "").target = self
        app.addItem(.separator())
        app.addItem(withTitle: "Quit Lithus", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q").target = NSApp

        let edit = NSMenu(title: "Edit")
        edit.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        edit.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        edit.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        edit.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        edit.addItem(.separator())
        edit.addItem(withTitle: "Find Notifications…", action: #selector(findNotifications(_:)), keyEquivalent: "f")
            .target = self

        let windowMenu = NSMenu(title: "Window")
        windowMenu.addItem(withTitle: "Close", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        windowMenu.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windowMenu.addItem(withTitle: "Zoom", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        windowMenu.addItem(.separator())
        windowMenu.addItem(withTitle: "Bring All to Front", action: #selector(NSApplication.arrangeInFront(_:)),
                           keyEquivalent: "").target = NSApp
        for menu in [app, edit, windowMenu] {
            let item = NSMenuItem()
            item.submenu = menu
            bar.addItem(item)
        }
        NSApp.windowsMenu = windowMenu
        return bar
    }

    private func showMainWindow() {
        popover.performClose(nil)
        if window?.isMiniaturized == true { window?.deminiaturize(nil) }
        NSApp.activate(ignoringOtherApps: true)
        window?.makeKeyAndOrderFront(nil)
    }

    @objc private func togglePopover(_ sender: NSStatusBarButton) {
        if popover.isShown {
            popover.performClose(sender)
        } else {
            popover.show(relativeTo: sender.bounds, of: sender, preferredEdge: .minY)
        }
    }

    @objc private func openSettings(_ sender: Any?) {
        context.section = .settings
        showMainWindow()
    }

    @objc private func findNotifications(_ sender: Any?) {
        context.section = .notifications
        context.focusNotificationSearch = true
        showMainWindow()
    }

    @objc private func viewLogs(_ sender: Any?) {
        context.openLogs()
        if context.error != nil { showMainWindow() }
    }

    @objc private func openDashboard(_ sender: Any?) {
        context.openDashboard()
    }
}
