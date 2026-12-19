// The page the support window loads: Intercom's loader stub, the vendor script and a few hooks, ported
// from the Mars CRM Mac app (SupportWebSession). It boots at once (the user asked for support), as a
// visitor or with the signed identity, and reports to the app through the `openskydive` message handler:
// `show` when the messenger opens, `ready` once its composer is drawn over the whole window (or 8 s
// later), `hide` when its own close is used and `failed` when the vendor script cannot load.
import Foundation

enum SupportPage {
    /// The Intercom workspace (the one Mars CRM boots); a public id, not a secret.
    static let appId = "ehh8276t"
    /// The page's origin as Intercom sees it; the homepage is on the same domain.
    static let baseURL = URL(string: "https://openskydive.bot/")!
    /// Brand orange, the homepage's `--orange` (site/style.css).
    static let actionColor = "#ff7a2f"

    /// Intercom's language code for the app's interface language.
    static var language: String {
        switch Bundle.main.preferredLocalizations.first ?? "en" {
        case "zh-Hans": return "zh-CN"
        case "zh-Hant": return "zh-TW"
        default: return "en"
        }
    }

    static func settings(identity: SupportIdentity?) -> [String: Any] {
        var settings: [String: Any] = [
            "api_base": "https://api-iam.intercom.io", "app_id": appId,
            "hide_default_launcher": true, "theme_mode": "system",
            "language_override": language, "action_color": actionColor,
        ]
        if let identity {
            settings["user_id"] = identity.userId
            settings["intercom_user_jwt"] = identity.token
        }
        return settings
    }

    /// The workspace's default brand name, shared with Mars CRM and not editable per domain on this plan; the
    /// page swaps text that is exactly this name for the app's own label (en, zh-Hans, zh-Hant).
    static let workspaceBrand = "MarsdataAI"

    static func json(_ value: Any) -> String {
        let data = (try? JSONSerialization.data(withJSONObject: value, options: [.fragmentsAllowed])) ?? Data("null".utf8)
        return String(decoding: data, as: UTF8.self)
    }

    /// The vendor floats its panel in a corner; `fill` stretches the box the messenger frame sits in over
    /// the whole window, writing only changed values so the observer's own writes end the loop.
    static func html(identity: SupportIdentity?) -> String {
        """
        <!doctype html><html><head><meta charset="utf-8">
        <meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
        <meta name="color-scheme" content="light dark">
        <style>html,body{margin:0;height:100%;background:transparent}</style></head><body><script>
        const post = message => window.webkit.messageHandlers.openskydive.postMessage(message);
        const filled = { top: '0', left: '0', right: '0', bottom: '0', width: '100%', height: '100%', 'max-height': 'none',
          'min-height': '0', 'border-radius': '0', 'box-shadow': 'none', transform: 'none' };
        const frame = () => document.querySelector('iframe[name^="intercom-messenger-frame"]');
        const fill = () => {
          const panel = frame()?.parentElement;
          if (!panel) return;
          for (const [name, value] of Object.entries(filled)) {
            if (panel.style.getPropertyValue(name) === value && panel.style.getPropertyPriority(name) === 'important') continue;
            panel.style.setProperty(name, value, 'important');
          }
        };
        // The header shows the workspace brand; a text node that is exactly that name becomes the app's label.
        // Message text is never touched: only an exact, whole-node match is replaced. The frame document is
        // same-origin; each new one (the vendor rebuilds its frame) gets its own observer.
        const brand = \(json(workspaceBrand)), label = \(json(String(ui: "OpenSkydive Support")));
        const relabel = node => {
          const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
          for (let t = node.nodeType === 3 ? node : walker.nextNode(); t; t = walker.nextNode()) {
            if (t.nodeValue.trim() === brand) t.nodeValue = t.nodeValue.replace(brand, label);
          }
        };
        const watched = new WeakSet();
        const watchFrame = () => {
          const doc = frame()?.contentDocument;
          if (!doc?.body || watched.has(doc)) return;
          watched.add(doc);
          relabel(doc.body);
          new MutationObserver(records => {
            for (const r of records) r.type === 'characterData' ? relabel(r.target) : r.addedNodes.forEach(relabel);
          }).observe(doc.body, { childList: true, subtree: true, characterData: true });
        };
        new MutationObserver(() => { fill(); watchFrame(); })
          .observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['style'] });
        setInterval(watchFrame, 250);
        const drawn = () => {
          const box = frame()?.parentElement?.getBoundingClientRect();
          const composer = frame()?.contentDocument?.querySelector('textarea, [contenteditable="true"]');
          return !!box && !!composer && box.width >= innerWidth - 1 && box.height >= innerHeight - 1;
        };
        const settings = \(json(settings(identity: identity)));
        window.intercomSettings = settings;
        const stub = function () { stub.c(arguments) }; stub.q = []; stub.c = args => stub.q.push(args);
        window.Intercom = stub;
        let watching;
        Intercom('onShow', () => {
          post('show');
          clearInterval(watching);
          const began = Date.now();
          watching = setInterval(() => {
            const done = drawn();
            if (!done && Date.now() - began < 8000) return;
            clearInterval(watching);
            requestAnimationFrame(() => requestAnimationFrame(() => post(done ? 'ready' : 'ready:timeout')));
          }, 50);
        });
        Intercom('onHide', () => post('hide'));
        Intercom('boot', settings);
        Intercom('show');
        const script = document.createElement('script');
        script.async = true;
        script.src = 'https://widget.intercom.io/widget/\(appId)';
        script.onerror = () => post('failed');
        document.head.appendChild(script);
        </script></body></html>
        """
    }
}
