// "Contact Support": the Intercom web messenger in an app window (port of the Mars CRM Mac app's
// SupportWebMessenger). Each open reads the signed identity from the local service; the same identity
// keeps the booted page, so a reopen only shows it again, and another identity (sign-in, sign-out, a
// renewed token) boots a fresh page on fresh storage, so the next person never sees the last one's chat.
import AppKit
import SwiftUI
import WebKit

@MainActor
final class SupportWindow: NSObject, NSWindowDelegate, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate {
    static let shared = SupportWindow()

    private var window: NSWindow?
    private var web: WKWebView?
    private var identity: SupportIdentity?
    private let status = SupportStatus()
    private var opening = false
    private var deadline: DispatchWorkItem?

    /// The interface language changed: the title follows (the overlay rebuilds itself, LocalizedRoot).
    func languageChanged() { window?.title = String(ui: "OpenSkydive Support") }

    /// Opens the window; `activate` false orders it front without taking focus (scripted checks).
    func show(activate: Bool = true) {
        guard !opening else { return }
        opening = true
        let window = self.window ?? makeWindow()
        self.window = window
        if activate { NSApp.activate(ignoringOtherApps: true); window.makeKeyAndOrderFront(nil) } else { window.orderFrontRegardless() }
        Task { @MainActor in
            let fetched = await SupportIdentity.fetch(port: AppSettings.shared.servicePort)
            opening = false
            if let web, status.state != .failed, fetched == identity, identity?.isFresh ?? true {
                web.evaluateJavaScript("Intercom('show')", completionHandler: nil)
            } else {
                load(identity: fetched)
            }
        }
    }

    private func makeWindow() -> NSWindow {
        let w = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 420, height: 680),
                         styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        w.title = String(ui: "OpenSkydive Support")
        w.minSize = NSSize(width: 360, height: 520)
        w.isReleasedWhenClosed = false
        w.delegate = self
        w.contentView = NSView()
        w.center()
        w.setFrameAutosaveName("OpenSkydiveSupport")
        return w
    }

    /// Boots a fresh page for `identity` (nil: a visitor) on its own non-persistent storage.
    private func load(identity: SupportIdentity?) {
        guard let content = window?.contentView else { return }
        self.identity = identity
        web?.removeFromSuperview()
        content.subviews.forEach { $0.removeFromSuperview() }
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        configuration.userContentController.add(WeakScriptHandler(self), name: "openskydive")
        let web = WKWebView(frame: content.bounds, configuration: configuration)
        web.autoresizingMask = [.width, .height]
        web.navigationDelegate = self
        web.uiDelegate = self
        web.setValue(false, forKey: "drawsBackground")
        content.addSubview(web)
        let overlay = NSHostingView(rootView: LocalizedRoot { SupportStatusView(status: status, retry: { [weak self] in self?.load(identity: self?.identity) }) })
        overlay.frame = content.bounds
        overlay.autoresizingMask = [.width, .height]
        content.addSubview(overlay)
        self.web = web
        status.state = .loading
        web.loadHTMLString(SupportPage.html(identity: identity), baseURL: SupportPage.baseURL)
        NSLog("OpenSkydive: support messenger booting as \(identity == nil ? "visitor" : "signed account")")
        // No `show` within 20 s (offline, blocked, refused): say so instead of a blank window.
        deadline?.cancel()
        let item = DispatchWorkItem { [weak self] in
            guard let self, self.status.state == .loading else { return }
            self.fail("timeout")
        }
        deadline = item
        DispatchQueue.main.asyncAfter(deadline: .now() + 20, execute: item)
    }

    private func fail(_ reason: String) {
        NSLog("OpenSkydive: support messenger failed (\(reason))")
        status.state = .failed
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let event = message.body as? String else { return }
        NSLog("OpenSkydive: support messenger \(event)")
        switch event {
        case "ready", "ready:timeout": status.state = .ready
        case "hide": window?.close()
        case "failed": fail("script")
        default: break
        }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { fail(error.localizedDescription) }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        fail(error.localizedDescription)
    }

    /// Links in the messenger (help articles, a URL support sends) open in the default browser.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url, ["http", "https", "mailto"].contains(url.scheme ?? "") { NSWorkspace.shared.open(url) }
        return nil
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
        if action.targetFrame?.isMainFrame == true, action.navigationType == .linkActivated, let url = action.request.url {
            NSWorkspace.shared.open(url)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    /// Closing keeps the booted page for a quick reopen; the vendor panel is hidden so a reopen shows it fresh.
    func windowWillClose(_ notification: Notification) {
        web?.evaluateJavaScript("window.Intercom && Intercom('hide')", completionHandler: nil)
    }
}

/// `WKUserContentController` retains its handlers; this keeps it from retaining the window controller.
private final class WeakScriptHandler: NSObject, WKScriptMessageHandler {
    weak var target: (any WKScriptMessageHandler)?
    init(_ target: any WKScriptMessageHandler) { self.target = target }
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(controller, didReceive: message)
    }
}
