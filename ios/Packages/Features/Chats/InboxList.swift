import CoreClient
import DesignSystem
import SwiftUI

/// InboxModel holds the inbox as the core streams it: the rows after each update, in the core's order, as many as one
/// page asks for. Its view runs it while it shows, so the core's subscription ends with the view.
@Observable
final class InboxModel {
    private(set) var rows: [InboxRow] = []
    /// Set once the core's first update has arrived, so an empty list is known to be empty rather than not yet filled.
    private(set) var loaded = false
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
                loaded = true
            }
        } catch {
            failed = true
        }
    }
}

/// InboxList draws the chat list from the core: each chat's title, in the core's order. A tap pushes the chat's
/// conversation route onto the stack it is drawn in, which owns the path. With no chat at all, it offers to link a chat
/// app, which openLink does: the stack's way to the link screens.
public struct InboxList: View {
    @State private var model: InboxModel
    private let openLink: () -> Void

    public init(core: any CoreAPI, openLink: @escaping () -> Void) {
        _model = State(initialValue: InboxModel(core: core))
        self.openLink = openLink
    }

    public var body: some View {
        List(model.rows) { row in
            NavigationLink(value: Route.conversation(.init(chatKey: row.key))) {
                Text(row.title)
            }
        }
        .overlay {
            if model.failed {
                ContentUnavailableView("Chats stopped updating", systemImage: "exclamationmark.triangle")
            } else if model.loaded && model.rows.isEmpty {
                EmptyState(
                    symbol: "bubble.left.and.bubble.right", title: "No chats yet",
                    message: "Link a chat app, and its chats show up here.",
                    action: .init("Link a chat app", run: openLink))
            }
        }
        .task { await model.observe() }
    }
}

#if DEBUG
    /// The inbox with two chats, from the generated fake: its preview, and its snapshot on the whole phone. It is drawn
    /// in a stack, as the app draws it, since a row's link outside one is disabled.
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
            return NavigationStack { InboxList(core: core, openLink: {}) }
        }
    }

    /// The inbox with no chat, once the core has said so: its preview, and its snapshot on the whole phone.
    public struct InboxListEmpty: View {
        public init() {}

        public var body: some View {
            var core = FakeCoreAPI()
            core.onObserveInbox = { _ in AsyncThrowingStream { $0.yield(.snapshot([])) } }
            return InboxList(core: core, openLink: {})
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
            return InboxList(core: core, openLink: {})
        }
    }

    #Preview("TwoChats") { InboxListTwoChats() }
    #Preview("Empty") { InboxListEmpty() }
    #Preview("Failed") { InboxListFailed() }
#endif
