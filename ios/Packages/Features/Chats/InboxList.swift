import CoreClient
import DesignSystem
import SwiftUI

/// InboxModel holds the inbox as the core streams it: the rows after each update, in the core's order, as many as one
/// page asks for. Its view runs it while it shows, so the core's subscription ends with the view.
@Observable
final class InboxModel {
    private(set) var rows: [InboxRow] = []
    /// Set once the stream has failed. The rows it gave stay, and the list says it stopped.
    private(set) var failed = false
    private let core: any CoreAPI

    init(core: any CoreAPI) {
        self.core = core
    }

    /// Applies each update as it arrives, until the view goes or the stream ends, and marks a failed stream.
    func observe() async {
        do {
            let request = ObserveInboxRequest(filter: .all, limit: UInt32(Tokens.Count.inboxPage))
            for try await update in core.observeInbox(request) {
                update.apply(to: &rows)
            }
        } catch {
            failed = true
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
        .overlay {
            if model.failed {
                ContentUnavailableView("Chats stopped updating", systemImage: "exclamationmark.triangle")
            }
        }
        .task { await model.observe() }
    }
}

#if DEBUG
    /// The inbox with two chats, from the generated fake: its preview, and its snapshot on the whole phone.
    public struct InboxListTwoChats: View {
        public init() {}

        public var body: some View {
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
    }

    /// The inbox once its stream failed: its preview, and its snapshot on the whole phone.
    public struct InboxListFailed: View {
        public init() {}

        public var body: some View {
            var core = FakeCoreAPI()
            core.onObserveInbox = { _ in
                AsyncThrowingStream { $0.finish(throwing: CoreAPIError.malformed("core.v1.ObserveInboxResponse")) }
            }
            return InboxList(core: core)
        }
    }

    #Preview("TwoChats") { InboxListTwoChats() }
    #Preview("Failed") { InboxListFailed() }
#endif
