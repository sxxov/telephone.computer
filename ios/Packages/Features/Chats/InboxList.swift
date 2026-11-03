import CoreClient
import SwiftUI

/// InboxModel holds the inbox as the core streams it: the rows after each update, in the core's order. Its view runs
/// it while it shows, so the core's subscription ends with the view.
@Observable
final class InboxModel {
    private(set) var rows: [InboxRow] = []
    private let core: any CoreAPI

    init(core: any CoreAPI) {
        self.core = core
    }

    /// Applies each update as it arrives, until the view goes or the stream ends. A failed stream keeps the rows it
    /// gave; showing the failure is the chat list's own work.
    func observe() async {
        do {
            for try await update in core.observeInbox(ObserveInboxRequest(filter: .all, limit: .max)) {
                update.apply(to: &rows)
            }
        } catch {
            return
        }
    }
}

/// InboxList draws the chat list from the core: each chat's title, in the core's order. ChatsScreen shows it once the
/// app shell gives the screen the process's core.
public struct InboxList: View {
    @State private var model: InboxModel

    public init(core: any CoreAPI) {
        _model = State(initialValue: InboxModel(core: core))
    }

    public var body: some View {
        List(model.rows) { row in
            Text(row.title)
        }
        .task { await model.observe() }
    }
}

#Preview("Two chats, from the generated fake") {
    var core = FakeCoreAPI()
    core.onObserveInbox = { _ in
        AsyncThrowingStream { stream in
            stream.yield(
                .snapshot([
                    InboxRow(key: "a", title: "Aisyah", kind: .direct, preview: .empty, lastActivityAt: .now),
                    InboxRow(key: "b", title: "Family", kind: .group, preview: .empty, lastActivityAt: .now),
                ]))
        }
    }
    return InboxList(core: core)
}
