// Entry point. OpenSkydive shows a Dock tile and a menu bar item (Settings can hide the Dock tile).
// Scripted launches (open -g, the launch options below) never activate it.
//
// Launch options (for scripted checks and screenshots; none of them activates the app):
//   --onboarding-page 0|1|2                                      first onboarding page, with --show onboarding
//   --show onboarding|hud|listening|running|tasks|settings|whatsnew|companion|draghelper   open one surface
//   --settings-tab general|shortcuts|voice|model|agents|service|permissions   first settings pane
//   --settings-search "<text>"                                   open settings with that sidebar search typed
//   --run "<instruction>"                                        send an instruction from the command bar
//   --render-iconset <dir>                                       write a placeholder AppIcon.iconset
//   --window-list <file>                                         write "<surface> <windowNumber>" lines
import AppKit

let arguments = CommandLine.arguments

if let i = arguments.firstIndex(of: "--render-iconset"), i + 1 < arguments.count {
    do {
        try BrandMark.writeIconset(to: URL(fileURLWithPath: arguments[i + 1]))
        exit(0)
    } catch {
        FileHandle.standardError.write("iconset: \(error)\n".data(using: .utf8)!)
        exit(1)
    }
}

MainActor.assumeIsolated {
    let app = NSApplication.shared
    let delegate = AppDelegate()
    app.delegate = delegate
    AppSettings.shared.applyDockPolicy()
    app.run()
}
