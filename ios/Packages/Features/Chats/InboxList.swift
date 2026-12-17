import Combine
import CoreClient
import DesignSystem
import SwiftUI

/// InboxList draws the chat list from the core, as WhatsApp's is (CH-1): a ChatListRow a chat, in the core's order,
/// each with its last activity said from now in the person's calendar. The core decides everything else a row shows.
/// Updates move and insert rows through the design system's row motion. A tap pushes the chat's conversation route
/// onto the stack it is drawn in, which owns the path. With no chat at all, it offers to link a chat app, which
/// openLink does: the stack's way to the link screens. Once the stream fails, the failure is a callout at the head of
/// the list, above the rows it gave, since a failure never shares pixels with a row; with no row it stands alone.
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
        List {
            if model.failed && !model.rows.isEmpty {
                Callout(
                    tone: .warning, symbol: "exclamationmark.triangle", message: "Chats stopped updating", on: .raised
                )
                .listRowSeparator(.hidden)
                .listRowInsets(
                    EdgeInsets(
                        top: Tokens.Space.x2, leading: Tokens.Layout.screenMarginList, bottom: Tokens.Space.x2,
                        trailing: Tokens.Layout.screenMarginList))
            }
            ForEach(model.rows) { row in
                NavigationLink(value: Route.conversation(.init(chatKey: row.key))) {
                    ChatListRow(row, time: row.lastActivityAt?.formatLastActivity(relativeTo: now, in: calendar))
                }
                .navigationLinkIndicatorVisibility(.hidden)
                // Lines run between rows only, as WhatsApp's do: none above the first or below the last.
                .listSectionSeparator(.hidden)
                .listRowInsets(
                    EdgeInsets(
                        top: 0, leading: Tokens.Layout.screenMarginList, bottom: 0,
                        trailing: Tokens.Layout.screenMarginList))
            }
        }
        .listStyle(.plain)
        .moveRows(by: model.rows.map(\.key))
        .overlay {
            if model.failed && model.rows.isEmpty {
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
