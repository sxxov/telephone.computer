import Combine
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

/// InboxList draws the chat list from the core, as WhatsApp's is (CH-1): a ChatListRow a chat, in the core's order,
/// each with its last activity said from now in the person's calendar. The core decides everything else a row shows.
/// Updates move and insert rows through the design system's row motion. The list never writes its scroll position: the
/// system's list keeps its offset as rows change, so a chat that moves to the top while the person is scrolled down
/// shifts the rows in view down one, as WhatsApp's does. A tap pushes the chat's conversation route onto
/// the stack it is drawn in, which owns the path. With no chat at all, it offers to link a chat app, which openLink
/// does: the stack's way to the link screens.
struct InboxList: View {
    @State private var model: InboxModel
    /// The moment the times are said from: when the list was drawn, and again each time the day changes, so a time
    /// reads "Yesterday" from the new day's first minute.
    @State private var now: Date
    /// The calendar the times are said in.
    @Environment(\.personCalendar) private var calendar
    private let openLink: () -> Void

    init(core: any CoreAPI, now: Date, openLink: @escaping () -> Void) {
        _model = State(initialValue: InboxModel(core: core))
        _now = State(initialValue: now)
        self.openLink = openLink
    }

    var body: some View {
        List(model.rows) { row in
            NavigationLink(value: Route.conversation(.init(chatKey: row.key))) {
                ChatListRow(row, time: row.lastActivityAt?.formatLastActivity(relativeTo: now, in: calendar))
            }
            .navigationLinkIndicatorVisibility(.hidden)
            // Lines run between rows only, as WhatsApp's do: none above the first or below the last.
            .listSectionSeparator(.hidden)
            .listRowInsets(
                EdgeInsets(
                    top: 0, leading: Tokens.Layout.screenMarginList, bottom: 0, trailing: Tokens.Layout.screenMarginList
                ))
        }
        .listStyle(.plain)
        .moveRows(by: model.rows.map(\.key))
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
        .onReceive(NotificationCenter.default.publisher(for: .NSCalendarDayChanged).receive(on: RunLoop.main)) { _ in
            now = .now
        }
    }
}
