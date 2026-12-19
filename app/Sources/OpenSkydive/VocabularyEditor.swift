// Settings > Voice > Speech recognition vocabulary: a row with the entry count and an Edit button, and
// the sheet it opens, a two-column table (Replace / With) edited in place, with + and − below it, in the
// pattern of a system replacement list. The rows are stored as AppSettings.vocabulary text
// (Vocabulary.text), saved on every change, so closing the sheet any way keeps the edits.
import SwiftUI

struct VocabularyRow: View {
    @ObservedObject var settings: AppSettings
    @State private var editing = false

    var body: some View {
        LabeledContent("Speech recognition vocabulary") {
            HStack(spacing: 8) {
                Text(summary).foregroundStyle(.secondary)
                Button("Edit…") { editing = true }
            }
        }
        .sheet(isPresented: $editing) { VocabularySheet(settings: settings) }
    }

    private var summary: String {
        let count = Vocabulary.entries(settings.vocabulary).count
        return count == 0 ? String(ui: "None") : String(ui: "\(count) entries")
    }
}

struct VocabularySheet: View {
    @ObservedObject var settings: AppSettings
    @Environment(\.dismiss) private var dismiss
    @State private var rows: [Vocabulary.Entry] = []
    @State private var selection: Set<Vocabulary.Entry.ID> = []
    /// The cell being edited; its row counts as selected, so − removes the row being typed in.
    @FocusState private var focused: Cell?

    private struct Cell: Hashable { let id: Vocabulary.Entry.ID; let heard: Bool }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            VStack(spacing: 0) {
                Table(rows, selection: $selection) {
                    TableColumn("Replace") { row in
                        TextField("", text: field(row.id, \.heard), prompt: Text("Heard as (optional)"))
                            .focused($focused, equals: Cell(id: row.id, heard: true))
                    }
                    TableColumn("With") { row in
                        TextField("", text: field(row.id, \.meant), prompt: Text("Word or name"))
                            .focused($focused, equals: Cell(id: row.id, heard: false))
                    }
                }
                .contextMenu(forSelectionType: Vocabulary.Entry.ID.self) { ids in
                    Button("Delete") { remove(ids.isEmpty ? selection : ids) }
                }
                .onDeleteCommand(perform: removeSelected)
                Divider()
                HStack(spacing: 0) {
                    Button(action: add) { Image(systemName: "plus").frame(width: 24, height: 20) }
                        .help("Add an entry")
                    Divider().frame(height: 16)
                    Button(action: removeSelected) { Image(systemName: "minus").frame(width: 24, height: 20) }
                        .help("Remove the selected entries")
                        .disabled(selection.isEmpty)
                    Spacer()
                }
                .buttonStyle(.borderless)
                .padding(4)
            }
            .background(.background)
            .clipShape(RoundedRectangle(cornerRadius: 6))
            .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(.separator))
            Text("“With” is a name or term the recogniser should expect. Fill in “Replace” too, and every time it hears that, it writes “With” instead. Running apps are added automatically.")
                .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            HStack {
                Spacer()
                Button("Done") { dismiss() }.keyboardShortcut(.defaultAction).buttonStyle(.borderedProminent)
            }
        }
        .padding(20)
        .frame(width: 560, height: 480)
        .onAppear { rows = Vocabulary.entries(settings.vocabulary) }
        .onChange(of: rows) { settings.vocabulary = Vocabulary.text(rows) }
        .onChange(of: focused) { if let cell = focused { selection = [cell.id] } }
    }

    private func field(_ id: Vocabulary.Entry.ID, _ key: WritableKeyPath<Vocabulary.Entry, String>) -> Binding<String> {
        Binding(
            get: { rows.first { $0.id == id }?[keyPath: key] ?? "" },
            set: { value in
                if let i = rows.firstIndex(where: { $0.id == id }) { rows[i][keyPath: key] = value }
            })
    }

    private func add() {
        let row = Vocabulary.Entry(heard: "", meant: "")
        rows.append(row)
        selection = [row.id]
        DispatchQueue.main.async { focused = Cell(id: row.id, heard: true) }
    }

    private func removeSelected() { remove(selection) }

    private func remove(_ ids: Set<Vocabulary.Entry.ID>) {
        focused = nil
        rows.removeAll { ids.contains($0.id) }
        selection.subtract(ids)
    }
}
