// The Account page's sheets and its memory section: the three plans with checkout in the browser,
// the log-upload consent sheet (it lists every file before anything is sent) and the memory notes.
import SwiftUI

/// Prices in yuan for a Mac set to mainland China, else in US dollars.
enum PlanCurrency {
    static var code: String { Locale.current.region?.identifier == "CN" ? "CNY" : "USD" }

    static func price(_ p: AccountPlan) -> String {
        if code == "CNY", let cny = p.cny { return "¥" + trim(cny) }
        return "$" + trim(p.usd)
    }

    private static func trim(_ v: Double) -> String { v == v.rounded() ? String(Int(v)) : String(format: "%.1f", v) }
}

struct AccountPlansSheet: View {
    @ObservedObject var model: AccountModel
    @Environment(\.dismiss) private var dismiss
    @State private var plans: [AccountPlan] = []
    @State private var busy: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Choose a plan").font(.title2.bold())
            Text("Monthly. Each plan unlocks the hosted model, log upload and long-term memory; higher plans include more usage.")
                .foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            HStack(alignment: .top, spacing: 12) {
                ForEach(plans) { p in card(p) }
            }
            if let e = model.error { Text(e).foregroundStyle(.orange).font(.caption) }
            HStack { Spacer(); Button("Close") { dismiss() }.keyboardShortcut(.cancelAction) }
        }
        .padding(24)
        .frame(width: 560)
        .task { plans = (try? await model.client.plans()) ?? [] }
    }

    private func card(_ p: AccountPlan) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(p.name).font(.headline)
            HStack(alignment: .firstTextBaseline, spacing: 2) {
                Text(PlanCurrency.price(p)).font(.system(size: 26, weight: .bold)).monospacedDigit()
                Text("/ month").foregroundStyle(.secondary)
            }
            ForEach(p.features ?? [], id: \.self) { Text(verbatim: "· \($0)").font(.caption).foregroundStyle(.secondary) }
            Spacer(minLength: 8)
            let current = model.status.plan == p.id
            Button(current ? String(ui: "Current plan") : String(ui: "Buy")) { buy(p) }
                .buttonStyle(.borderedProminent)
                .disabled(current || busy != nil)
        }
        .padding(16)
        .frame(maxWidth: .infinity, minHeight: 170, alignment: .topLeading)
        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(.quaternary.opacity(0.5)))
    }

    private func buy(_ p: AccountPlan) {
        guard model.status.signedIn else { Task { await model.signIn() }; return }
        busy = p.id
        Task {
            defer { busy = nil }
            do {
                NSWorkspace.shared.open(try await model.client.checkoutURL(plan: p.id, currency: PlanCurrency.code))
                model.error = nil
                Task { await model.watchPayment() }
            } catch { model.error = error.localizedDescription }
        }
    }
}

struct AccountLogsSheet: View {
    let client: AccountClient
    @Environment(\.dismiss) private var dismiss
    @State private var files: [AccountFile] = []
    @State private var note = ""
    @State private var result: String?
    @State private var sending = false

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Send logs to support").font(.title2.bold())
            Text("These files go to OpenSkydive support so they can find what went wrong. Keys and tokens are removed first; screenshots and screen contents are never sent.")
                .foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            ForEach(files) { f in
                LabeledContent(f.name, value: ByteCountFormatter.string(fromByteCount: Int64(f.bytes), countStyle: .file))
            }
            TextField("What happened? (optional)", text: $note, axis: .vertical).lineLimit(3...6)
            if let result { Text(result).font(.callout).textSelection(.enabled) }
            HStack {
                Spacer()
                Button("Close") { dismiss() }.keyboardShortcut(.cancelAction)
                Button(sending ? String(ui: "Sending…") : String(ui: "Send")) { send() }
                    .buttonStyle(.borderedProminent).disabled(sending || files.isEmpty || result != nil)
            }
        }
        .padding(24)
        .frame(width: 480)
        .task { files = (try? await client.logFiles()) ?? [] }
    }

    private func send() {
        sending = true
        Task {
            defer { sending = false }
            do { result = String(ui: "Sent. Quote ticket \(try await client.sendLogs(note: note)) when you contact support.") }
            catch { result = error.localizedDescription }
        }
    }
}

struct AccountMemorySection: View {
    @ObservedObject var model: AccountModel

    var body: some View {
        Section {
            Toggle("Keep a long-term memory in my account", isOn: Binding(
                get: { model.status.memorySync },
                set: { on in Task {
                    await model.run { try await model.client.memorySync(on) }
                    model.notes = on ? ((try? await model.client.memory()) ?? []) : []
                } }))
            ForEach(model.notes) { n in
                HStack(alignment: .top) {
                    Text(n.text).font(.callout).fixedSize(horizontal: false, vertical: true)
                    Spacer()
                    Button { Task {
                        try? await model.client.deleteMemory(n.id)
                        model.notes.removeAll { $0.id == n.id }
                    } } label: { Image(systemName: "trash") }
                        .buttonStyle(.borderless).accessibilityLabel("Delete")
                }
            }
        } header: {
            Text("Long-term memory")
        } footer: {
            Text("When on, what you ask for and the tasks the agent finishes are kept in your account and given to the agent on any Mac you sign in to. Delete any line here.")
                .font(.caption).foregroundStyle(.secondary)
        }
    }
}
