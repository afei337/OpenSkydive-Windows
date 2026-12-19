// Menu bar item and the wiring between the service supervisor, the HUD, onboarding and settings.
import AppKit
import SwiftUI

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate {
    let settings = AppSettings.shared
    let supervisor = ServiceSupervisor()
    private(set) var hud: HUDController!
    private var statusItem: NSStatusItem!
    private var onboarding: NSWindow?
    private var settingsWindow: NSWindow?
    private var whatsNewWindow: NSWindow?
    private let hotkeys = HotkeyCenter()
    private let sigterm = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)

    func applicationDidFinishLaunching(_ note: Notification) {
        hud = HUDController(settings: settings, supervisor: supervisor)
        hud.onOpenSettings = { [weak self] in self?.showSettings() }
        // SIGTERM (kill, launchd, logout) goes through terminate so an owned service is stopped too.
        signal(SIGTERM, SIG_IGN)
        sigterm.setEventHandler { NSApp.terminate(nil) }
        sigterm.resume()
        installStatusItem()
        DockTile.show(open: false)
        MainMenu.install(target: self)
        supervisor.start()
        MarsVoice.shared.start()
        // A scripted launch (a screenshot or check, maybe of a copy outside /Applications) leaves the login item alone.
        if !scripted { LoginItem.apply() }
        registerHotkeys()
        UpdateCheck.shared.start(resultPath: launchOption("--update-result"))
        NotificationCenter.default.addObserver(forName: AppSettings.hotkeysChanged, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.registerHotkeys() }
        }
        NotificationCenter.default.addObserver(forName: AppLanguage.changed, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.languageChanged() }
        }
        if let instruction = launchOption("--run") {
            // Scripted end-to-end check: type an instruction into the command bar and send it.
            hud.show(takeKey: false)
            hud.model.text = instruction
            hud.model.submit()
            writeWindowList(surface: "run")
        } else if arguments.contains("--voice") {
            // Scripted end-to-end check: voice mode, fed from OPENSKYDIVE_VOICE_FILE instead of the microphone.
            hud.show(takeKey: false)
            hud.model.startVoice(continuous: true)
            writeWindowList(surface: "voice")
        } else if let surface = launchOption("--show") {
            show(surface: surface)
        } else if !settings.onboardingDone || !Permissions.allGranted {
            showOnboarding(activate: false, page: settings.onboardingDone ? 1 : 0)
        } else if WhatsNewFeed.hasUnseen {
            // Once per release, after onboarding: what changed since the last one this user saw.
            showWhatsNew(activate: false)
        }
    }

    private var scripted: Bool { ["--run", "--voice", "--show"].contains(where: arguments.contains) }

    /// A click on the Dock tile toggles the command bar, which flies up out of the tile and back into it.
    /// The anchor is the tile itself; the pointer location stands in when the Dock cannot be read.
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if onboarding?.isVisible != true && settingsWindow?.isVisible != true {
            hud.dockClicked(at: PanelFlight.dockTileCentre() ?? NSEvent.mouseLocation)
        }
        return true
    }

    /// openskydive://settings (the agents' open_settings tool, a link or `open` in a shell) and
    /// openskydive://permissions and openskydive://support come to the front: the user asked for them. openskydive://bar opens the
    /// command bar like a scripted open, without taking typing from the front app; a click on it does.
    /// openskydive://scale (the agents' resize_bar tool) changes the bar's size in place (HUDScale), and
    /// openskydive://set (their change_settings tool) the language and other settings (SettingsLink).
    func application(_ application: NSApplication, open urls: [URL]) {
        for url in urls where url.scheme == "openskydive" {
            switch url.host ?? url.path {
            case "settings": showSettings()
            case "permissions": showOnboarding(page: 1)
            case "onboarding": showOnboarding()
            case "support": SupportWindow.shared.show()
            case "whats-new": showWhatsNew()
            case "bar", "hud": if !hud.isVisible { hud.show(takeKey: false) } // an open bar keeps its focus
            case "scale":
                let s = AppSettings.shared
                if let target = HUDScale.target(of: url, from: s.hudScale) { s.hudScale = target } else { NSLog("OpenSkydive: unusable link \(url)") }
            case "set": SettingsLink.apply(url, to: settings, model: hud.model)
            default: NSLog("OpenSkydive: unknown link \(url)")
            }
        }
    }

    func applicationWillTerminate(_ note: Notification) {
        supervisor.stopOwnedService()
    }

    // MARK: Surfaces

    func show(surface: String) {
        switch surface {
        case "onboarding": showOnboarding(activate: false, page: Int(launchOption("--onboarding-page") ?? "") ?? 0)
        case "settings": showSettings(activate: false)
        case "whatsnew", "whats-new": showWhatsNew(activate: false)
        case "hud": hud.show(takeKey: false)
        case "support": SupportWindow.shared.show(activate: false)
        case "listening": hud.show(takeKey: false); hud.model.previewListening()
        case "running": hud.show(takeKey: false); hud.model.previewRunning()
        case "failed": hud.show(takeKey: false); hud.model.previewFailed()
        case "tasks": hud.show(takeKey: false); hud.model.previewTasks()
        case "typing", "steer", "stopped", "finished", "output", "thinking": hud.show(takeKey: false); hud.model.preview(surface)
        case "companion": hud.companion.preview()
        case "draghelper":
            NSWorkspace.shared.open(Permission.accessibility.settingsURL, configuration: Self.background)
            DragHelper.shared.present(for: .accessibility)
        default: NSLog("OpenSkydive: unknown surface \(surface)")
        }
        writeWindowList(surface: surface)
    }

    /// Opens onboarding on `page` (0 what it does, 1 permissions, 2 shortcuts); an open window keeps its page.
    /// Finishing it opens the command bar, ready for the first task.
    func showOnboarding(activate: Bool = true, page: Int = 0) {
        if onboarding?.isVisible != true {
            let view = OnboardingView(startPage: page, onFinish: { [weak self] in
                // A new user learns the current app here, so this release's What's New is not shown to them.
                if self?.settings.onboardingDone == false { WhatsNewFeed.markSeen() }
                self?.settings.onboardingDone = true
                self?.onboarding?.close()
                self?.hud.show()
            })
            if let w = onboarding {
                w.contentView = NSHostingView(rootView: LocalizedRoot { view })
            } else {
                let w = makeWindow(title: String(ui: "Welcome to OpenSkydive"), view: view, size: Onb.size)
                w.titleVisibility = .hidden
                w.isMovableByWindowBackground = true
                w.backgroundColor = NSColor(white: 0.04, alpha: 1)
                onboarding = w
            }
        }
        present(onboarding!, activate: activate)
    }

    /// The SwiftUI windows rebuild themselves (LocalizedRoot); AppKit titles and the main menu are set again here.
    private func languageChanged() {
        MainMenu.install(target: self)
        onboarding?.title = String(ui: "Welcome to OpenSkydive")
        settingsWindow?.title = String(ui: "OpenSkydive Settings")
        whatsNewWindow?.title = String(ui: "What's New")
        SupportWindow.shared.languageChanged()
    }

    @objc func showSettings(activate: Bool = true) {
        if settingsWindow == nil {
            let view = SettingsView(supervisor: supervisor, onboarding: { [weak self] in self?.showOnboarding(page: 1) })
            settingsWindow = makeWindow(title: String(ui: "OpenSkydive Settings"), view: view, size: NSSize(width: 640, height: 600))
        }
        present(settingsWindow!, activate: activate)
    }

    /// The updates of the bundled feed (WhatsNewView); opening it records the newest release as seen.
    @objc func showWhatsNew(activate: Bool = true) {
        guard let feed = WhatsNewFeed.shared else { return }
        if whatsNewWindow == nil {
            whatsNewWindow = makeWindow(title: String(ui: "What's New"), view: WhatsNewView(feed: feed), size: WhatsNewView.size)
        }
        WhatsNewFeed.markSeen()
        present(whatsNewWindow!, activate: activate)
    }

    private static var background: NSWorkspace.OpenConfiguration {
        let c = NSWorkspace.OpenConfiguration()
        c.activates = false
        return c
    }

    private func makeWindow<V: View>(title: String, view: V, size: NSSize) -> NSWindow {
        let w = NSWindow(contentRect: NSRect(origin: .zero, size: size),
                         styleMask: [.titled, .closable, .miniaturizable, .fullSizeContentView],
                         backing: .buffered, defer: false)
        w.title = title
        w.titlebarAppearsTransparent = true
        w.isReleasedWhenClosed = false
        w.contentView = NSHostingView(rootView: LocalizedRoot { view })
        w.center()
        return w
    }

    /// User-initiated opens activate the app; scripted opens (launch options) only order front.
    private func present(_ w: NSWindow, activate: Bool) {
        if activate {
            NSApp.activate(ignoringOtherApps: true)
            w.makeKeyAndOrderFront(nil)
        } else {
            w.orderFrontRegardless()
        }
    }

    // MARK: Hotkeys

    private func registerHotkeys() {
        hotkeys.unregisterAll()
        var unavailable: Set<String> = []
        if !hotkeys.register(settings.launcherHotkey, action: { [weak self] in self?.hud.toggle() }) {
            unavailable.insert(settings.launcherHotkey.display)
        }
        if !hotkeys.register(settings.stopHotkey, action: { [weak self] in self?.hud.model.stop() }) {
            unavailable.insert(settings.stopHotkey.display)
        }
        if settings.unavailableHotkeys != unavailable { settings.unavailableHotkeys = unavailable }
        hud.watchVoiceKey(VoiceKey(rawValue: settings.voiceKey) ?? .standard)
    }

    // MARK: Status item

    private func installStatusItem() {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        statusItem.button?.image = BrandMark.menuBarImage()
        let menu = NSMenu()
        menu.delegate = self
        statusItem.menu = menu
    }

    func menuNeedsUpdate(_ menu: NSMenu) {
        menu.removeAllItems()
        let status = NSMenuItem(title: supervisor.summary, action: nil, keyEquivalent: "")
        status.isEnabled = false
        menu.addItem(status)
        menu.addItem(.separator())
        menu.addItem(item(String(ui: "Open Command Bar  (\(settings.launcherHotkey.display))"), #selector(toggleHUD)))
        menu.addItem(item(String(ui: "Stop  (\(settings.stopHotkey.display))"), #selector(stopRun)))
        menu.addItem(.separator())
        menu.addItem(item(String(ui: "Permissions…"), #selector(openOnboarding)))
        if WhatsNewFeed.shared != nil { menu.addItem(item(String(ui: "What's New"), #selector(openWhatsNew))) }
        menu.addItem(item(String(ui: "Settings…"), #selector(openSettings), key: ","))
        menu.addItem(item(String(ui: "Contact Support…"), #selector(contactSupport)))
        menu.addItem(item(UpdateCheck.shared.menuTitle, #selector(checkForUpdates)))
        menu.addItem(.separator())
        menu.addItem(item(String(ui: "Quit OpenSkydive"), #selector(quit), key: "q"))
    }

    private func item(_ title: String, _ action: Selector, key: String = "") -> NSMenuItem {
        let i = NSMenuItem(title: title, action: action, keyEquivalent: key)
        i.target = self
        return i
    }

    @objc func toggleHUD() { hud.toggle() }
    @objc private func stopRun() { hud.model.stop() }
    @objc func openOnboarding() { showOnboarding(page: 1) }
    @objc func openSettings() { showSettings() }
    @objc func contactSupport() { SupportWindow.shared.show() }
    @objc func openWhatsNew() { showWhatsNew() }
    @objc func checkForUpdates() { UpdateCheck.shared.menuAction() }
    @objc private func quit() { NSApp.terminate(nil) }

    // MARK: Launch options

    private func launchOption(_ name: String) -> String? {
        guard let i = arguments.firstIndex(of: name), i + 1 < arguments.count else { return nil }
        return arguments[i + 1]
    }

    /// Writes the window numbers of the visible app windows (status items and hidden system windows excluded) so a script can capture them by id.
    private func writeWindowList(surface: String) {
        guard let path = launchOption("--window-list") else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) {
            let lines = NSApp.windows.filter { $0.isVisible && !(String(describing: type(of: $0)).contains("StatusBar")) }.map { w in
                "\(surface) \(w.windowNumber) \(type(of: w)) \(Int(w.frame.width))x\(Int(w.frame.height)) key=\(w.isKeyWindow)"
            }
            try? (lines.joined(separator: "\n") + "\n").write(toFile: path, atomically: true, encoding: .utf8)
        }
    }
}
