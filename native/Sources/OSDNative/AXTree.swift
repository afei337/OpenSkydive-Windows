import ApplicationServices
import Foundation

final class AXStore {
    private let lock = NSLock()
    private var byPID: [pid_t: [Int: AXUIElement]] = [:]

    func set(pid: pid_t, elements: [Int: AXUIElement]) { lock.withLock { byPID[pid] = elements } }
    func element(pid: pid_t, index: Int) -> AXUIElement? { lock.withLock { byPID[pid]?[index] } }
    func allElements(pid: pid_t) -> [Int: AXUIElement] { lock.withLock { byPID[pid] ?? [:] } }
    func pids() -> [pid_t] { lock.withLock { Array(byPID.keys) } }
    func prune(keep: (pid_t) -> Bool) { lock.withLock { byPID = byPID.filter { keep($0.key) } } }
    func clear(pid: pid_t? = nil) {
        lock.withLock { if let pid { byPID.removeValue(forKey: pid) } else { byPID.removeAll() } }
    }
}

private struct NodeProps {
    let role: String
    let roleDesc: String
    let title: String
    let desc: String
    let help: String
    let id: String
    let value: AnyObject?
    let enabled: Bool?
    let selected: Bool?
    let disclosing: Bool?
    let children: [AXUIElement]
}

enum AXTree {
    private static let maxNodes = 1200
    private static let maxDepth = 24
    private static let maxListChildren = 80
    private static let primaryActions: Set<String> = [
        "AXPress", "AXConfirm", "AXShowDefaultUI", "AXShowAlternateUI", "AXPick",
    ]
    private static let skipActionRoles: Set<String> = [
        "AXStaticText", "AXImage", "AXCell", "AXColumn", "AXRow",
    ]
    private static let batchAttrs: CFArray = [
        kAXRoleAttribute, kAXRoleDescriptionAttribute, kAXTitleAttribute,
        kAXDescriptionAttribute, kAXHelpAttribute, kAXIdentifierAttribute,
        kAXValueAttribute, kAXEnabledAttribute, kAXSelectedAttribute,
        "AXDisclosing", kAXChildrenAttribute,
    ] as CFArray

    /// Snapshot the main window and menu bar of `app` in the contract's AX text format.
    static func dump(app: ResolvedApp, store: AXStore) throws -> String {
        guard AXIsProcessTrusted() else { throw NativeError.permission("accessibility") }
        AXHelpers.enableManualAccessibilityIfNeeded(pid: app.pid)
        let appEl = AXUIElementCreateApplication(app.pid)
        guard let winEl = AXHelpers.mainWindowElement(pid: app.pid) else {
            throw NativeError.notFound("no accessible window for \(app.name)")
        }

        let winTitle = clean(AXHelpers.str(winEl, kAXTitleAttribute))
        var lines: [String] = ["Window: \"\(winTitle)\", App: \(app.name)."]
        var map: [Int: AXUIElement] = [:]
        var nextIndex = 0

        walk(winEl, depth: 0, lines: &lines, map: &map, nextIndex: &nextIndex)

        if let menuBar = AXHelpers.attr(appEl, kAXMenuBarAttribute) {
            let mb = menuBar as! AXUIElement
            let mbIdx = nextIndex; nextIndex += 1
            map[mbIdx] = mb
            lines.append("\(mbIdx) menu bar")
            for item in AXHelpers.children(mb) {
                let title = clean(AXHelpers.str(item, kAXTitleAttribute))
                if title.isEmpty || title == "Apple" { continue }
                let idx = nextIndex; nextIndex += 1
                map[idx] = item
                lines.append("\t\(idx) \(title)")
            }
        }

        store.set(pid: app.pid, elements: map)
        return lines.joined(separator: "\n")
    }

    private static func fetchProps(_ el: AXUIElement) -> NodeProps {
        var ref: CFArray?
        guard AXUIElementCopyMultipleAttributeValues(el, batchAttrs, [], &ref) == .success,
              let arr = ref as? [AnyObject], arr.count >= 11 else {
            return NodeProps(
                role: AXHelpers.str(el, kAXRoleAttribute),
                roleDesc: AXHelpers.str(el, kAXRoleDescriptionAttribute),
                title: AXHelpers.str(el, kAXTitleAttribute),
                desc: AXHelpers.str(el, kAXDescriptionAttribute),
                help: AXHelpers.str(el, kAXHelpAttribute),
                id: AXHelpers.str(el, kAXIdentifierAttribute),
                value: AXHelpers.attr(el, kAXValueAttribute),
                enabled: AXHelpers.bool(el, kAXEnabledAttribute),
                selected: AXHelpers.bool(el, kAXSelectedAttribute),
                disclosing: AXHelpers.bool(el, "AXDisclosing"),
                children: AXHelpers.children(el)
            )
        }
        func s(_ i: Int) -> String { (arr[i] as? String) ?? ((arr[i] as? NSNumber)?.stringValue ?? "") }
        func b(_ i: Int) -> Bool? { (arr[i] as? Bool) ?? (arr[i] as? NSNumber)?.boolValue }
        let val: AnyObject? = (CFGetTypeID(arr[6]) == AXValueGetTypeID() && isAXError(arr[6])) ? nil : arr[6]
        let kids = (arr[10] as? [AXUIElement]) ?? []
        return NodeProps(
            role: s(0), roleDesc: s(1), title: s(2), desc: s(3), help: s(4), id: s(5),
            value: val, enabled: b(7), selected: b(8), disclosing: b(9), children: kids
        )
    }

    private static func isAXError(_ obj: AnyObject) -> Bool {
        var err = AXError.success
        return AXValueGetValue(obj as! AXValue, .axError, &err)
    }

    private static func walk(
        _ el: AXUIElement, depth: Int,
        lines: inout [String], map: inout [Int: AXUIElement], nextIndex: inout Int
    ) {
        if nextIndex >= maxNodes || depth > maxDepth { return }
        let p = fetchProps(el)
        let sec = skipActionRoles.contains(p.role) ? [] : secondaryActions(el)

        if depth > 0 && p.role == "AXGroup" && !p.children.isEmpty
            && clean(p.title).isEmpty && clean(p.desc).isEmpty && clean(p.id).isEmpty
            && clean(p.help).isEmpty && formatValue(p.value, role: p.role).isEmpty && sec.isEmpty {
            for child in p.children {
                if nextIndex >= maxNodes { break }
                walk(child, depth: depth, lines: &lines, map: &map, nextIndex: &nextIndex)
            }
            return
        }

        let idx = nextIndex; nextIndex += 1
        map[idx] = el
        lines.append("\(String(repeating: "\t", count: depth))\(idx) \(formatElement(p, sec: sec))")

        let isList = p.role == "AXOutline" || p.role == "AXTable" || p.role == "AXList"
        let limit = isList ? min(p.children.count, maxListChildren) : p.children.count
        for i in 0..<limit {
            if nextIndex >= maxNodes { break }
            walk(p.children[i], depth: depth + 1, lines: &lines, map: &map, nextIndex: &nextIndex)
        }
    }

    private static func normalizeRoleDesc(_ raw: String, role: String) -> String {
        switch raw {
        case "group", "collection": return "container"
        case "generic element": return "element"
        case "": return humanizeRole(role)
        default: return raw
        }
    }

    private static func formatElement(_ p: NodeProps, sec: [String]) -> String {
        let roleDesc = normalizeRoleDesc(p.roleDesc.lowercased(), role: p.role)
        var title = clean(p.title)
        var desc = clean(p.desc)
        let help = clean(p.help)
        var id = clean(p.id)
        let val = formatValue(p.value, role: p.role)

        if p.role == "AXButton" {
            if title.isEmpty && !desc.isEmpty && desc == id { title = desc; desc = ""; id = "" }
            else if !title.isEmpty && desc.caseInsensitiveCompare(title) == .orderedSame { desc = "" }
        }

        var states: [String] = []
        if p.enabled == false { states.append("disabled") }
        if p.selected == true { states.append("selected") }
        if p.disclosing == true { states.append("expanded") }

        var attrs: [String] = []
        if !desc.isEmpty && desc != title { attrs.append("Description: \(desc)") }
        if !help.isEmpty { attrs.append("Help: \(help)") }
        if !id.isEmpty && id != title { attrs.append("ID: \(id)") }
        if !val.isEmpty && val != title { attrs.append("Value: \(val)") }
        if !sec.isEmpty { attrs.append("Secondary Actions: \(sec.joined(separator: ", "))") }

        var head = roleDesc
        if !states.isEmpty { head += " (\(states.joined(separator: ", ")))" }
        if !title.isEmpty {
            head += " \(title)"
            if !attrs.isEmpty { head += ", " + attrs.joined(separator: ", ") }
        } else if !attrs.isEmpty {
            head += " " + attrs.joined(separator: ", ")
        }
        return head
    }

    private static func formatValue(_ raw: AnyObject?, role: String) -> String {
        guard let raw else { return "" }
        if let s = raw as? String {
            let trimmed = clean(s)
            return trimmed.count > 200 ? String(trimmed.prefix(200)) + "…" : trimmed
        }
        if let n = raw as? NSNumber,
           role == "AXCheckBox" || role == "AXRadioButton" || role == "AXSlider" || role == "AXSplitter" {
            return n.stringValue
        }
        return ""
    }

    private static func secondaryActions(_ el: AXUIElement) -> [String] {
        var out: [String] = []
        for raw in AXHelpers.actions(el) {
            if primaryActions.contains(raw) { continue }
            if raw.hasPrefix("Name:") {
                let firstLine = raw.split(separator: "\n", maxSplits: 1).first ?? ""
                let name = String(firstLine.dropFirst(5)).trimmingCharacters(in: .whitespaces)
                if !name.isEmpty && !out.contains(name) { out.append(name) }
            } else if raw.hasPrefix("AX") {
                let name = formatAXActionName(String(raw.dropFirst(2)))
                if !name.isEmpty && !out.contains(name) { out.append(name) }
            }
        }
        return out
    }

    private static func formatAXActionName(_ s: String) -> String {
        switch s {
        case "ScrollUpByPage": return "Scroll Up"
        case "ScrollDownByPage": return "Scroll Down"
        case "ScrollLeftByPage": return "Scroll Left"
        case "ScrollRightByPage": return "Scroll Right"
        default:
            var words = ""
            for ch in s { if ch.isUppercase && !words.isEmpty { words.append(" ") }; words.append(ch) }
            return words
        }
    }

    private static func humanizeRole(_ role: String) -> String {
        let stripped = role.hasPrefix("AX") ? String(role.dropFirst(2)) : role
        var out = ""
        for ch in stripped { if ch.isUppercase && !out.isEmpty { out.append(" ") }; out.append(ch.lowercased()) }
        return out.isEmpty ? "element" : out
    }

    private static func clean(_ s: String) -> String {
        s.replacingOccurrences(of: "\r\n", with: " ")
            .replacingOccurrences(of: "\n", with: " ")
            .replacingOccurrences(of: "\r", with: " ")
            .trimmingCharacters(in: .whitespaces)
    }
}
