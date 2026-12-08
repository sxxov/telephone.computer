import CoreClient
import DesignSystem
import SwiftUI

/// ConversationScreen is one chat (Route.conversation): its bar, its timeline, and the composer, or the line that says
/// the source takes no message here (RFC 6.4). It is pushed on the app's stack, whose bar it fills.
public struct ConversationScreen: View {
    @State private var model: ConversationModel
    @Environment(\.locale) private var locale
    @Environment(\.timeZone) private var timeZone
    private let onAttach: (() -> Void)?

    /// onAttach opens the attachment picker. Attach is drawn only while the chat takes files and there is a picker.
    public init(core: any CoreAPI, chatKey: String, onAttach: (() -> Void)? = nil) {
        _model = State(initialValue: ConversationModel(core: core, chatKey: chatKey))
        self.onAttach = onAttach
    }

    public var body: some View {
        ConversationColumn {
            CollectionTimeline(feed: model.feed) { row in
                Bubble(row, time: row.sentAt.formatted(timeStyle))
            }
        } reply: {
            EmptyView()
        } composer: {
            foot
        }
        .background(.surfaceConversationCanvas)
        .overlay {
            if model.failed {
                ContentUnavailableView("This chat stopped updating", systemImage: "exclamationmark.triangle")
            }
        }
        .navigationTitle(model.chat?.title ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            // The bar's trailing side is the history ring's, left of search: both features draw there.
            ToolbarItem(placement: .topBarLeading) {
                if let chat = model.chat {
                    Avatar(initials: chat.initials, size: Avatar.Size.bar)
                }
            }
            .sharedBackgroundVisibility(.hidden)
        }
        .alert(
            "Message not sent", isPresented: isUnsentShown, presenting: model.unsent,
            actions: { _ in Button("OK") {} },
            message: { unsent in Text(unsent.explanation) }
        )
        .task { await model.observe() }
    }

    @ViewBuilder private var foot: some View {
        switch model.foot {
        case .waiting:
            EmptyView()
        case .composer(let attach):
            Composer(
                text: $model.composerText, onAttach: attach ? onAttach : nil,
                onSend: { Task { await model.send() } }
            )
            .padding(.bottom, Tokens.Space.x2)
        case .readOnly:
            // A bar the width of the screen, as the source draws it, so the words keep the most room per line.
            Text(ConversationModel.Unsent.readOnly)
                .font(Tokens.Typography.supporting)
                .foregroundStyle(.textSecondary)
                .multilineTextAlignment(.center)
                .frame(maxWidth: .infinity)
                .padding(.horizontal, Tokens.Layout.screenMarginList)
                .padding(.vertical, Tokens.Space.x3)
                .background(.surfaceBarConversation, ignoresSafeAreaEdges: .bottom)
        }
    }

    /// A message's time as the person's clock shows it, from the environment, so a snapshot can pin it.
    private var timeStyle: Date.FormatStyle {
        Date.FormatStyle(date: .omitted, time: .shortened, locale: locale, timeZone: timeZone)
    }

    private var isUnsentShown: Binding<Bool> {
        Binding(get: { model.unsent != nil }, set: { if !$0 { model.unsent = nil } })
    }
}

extension ConversationModel.Unsent {
    /// What the read-only line and a send refused for it both say.
    static let readOnly = "You can't send messages to this chat."

    /// What the alert says to the person whose words stayed in the composer.
    var explanation: String {
        switch self {
        case .refused(.chatReadOnly): Self.readOnly
        case .refused(.tooLong): "This message is too long for this chat."
        case .refused(.tooLarge): "This file is too large for this chat."
        case .refused(.kindNotAllowed): "This chat doesn't take this kind of message."
        case .failed: "The message couldn't be sent. Try again."
        }
    }
}

#if DEBUG
    /// A chat whose first page is not in yet: its bar and composer, over an empty timeline.
    public struct ConversationScreenWaiting: View {
        public init() {}

        public var body: some View {
            var core = FakeCoreAPI()
            core.onObserveChat = { _ in .makeStream([.makePreview("Aisyah", initials: "A")]) }
            core.onObserveTimeline = { _ in AsyncThrowingStream { _ in } }
            return NavigationStack { ConversationScreen(core: core, chatKey: "aisyah") }
        }
    }

    /// A chat shorter than its room, which opens at its top.
    public struct ConversationScreenShortChat: View {
        public init() {}

        public var body: some View {
            let rows = [
                TimelineRow.makeSample("Are you still coming tonight?"),
                .makeSample("Yes! Leaving work now", fromMe: true, run: .first),
                .makeSample("Should I bring anything?", fromMe: true, run: .last),
                .makeSample("Just yourself. And maybe some ice"),
            ]
            var core = FakeCoreAPI()
            core.onObserveChat = { _ in .makeStream([.makePreview("Aisyah", initials: "A")]) }
            core.onObserveTimeline = { _ in .makeStream(rows) }
            return NavigationStack { ConversationScreen(core: core, chatKey: "aisyah") }
        }
    }

    /// A chat whose stream failed after its first page.
    public struct ConversationScreenFailed: View {
        public init() {}

        public var body: some View {
            var core = FakeCoreAPI()
            core.onObserveChat = { _ in .makeStream([.makePreview("Aisyah", initials: "A")]) }
            core.onObserveTimeline = { _ in
                AsyncThrowingStream { $0.finish(throwing: CoreAPIError.malformed("core.v1.ObserveTimelineResponse")) }
            }
            return NavigationStack { ConversationScreen(core: core, chatKey: "aisyah") }
        }
    }

    #Preview("Waiting") { ConversationScreenWaiting() }
    #Preview("ShortChat") { ConversationScreenShortChat() }
    #Preview("Failed") { ConversationScreenFailed() }

    extension AsyncThrowingStream where Failure == any Error {
        /// A stream whose first update is a snapshot of rows, and which then stays open as the core's does.
        fileprivate nonisolated static func makeStream<Row>(_ rows: [Row]) -> Self where Element == Observed<Row> {
            AsyncThrowingStream { $0.yield(.snapshot(rows)) }
        }
    }

    extension ChatRow {
        /// A chat with one person, whose source lets them send to it, with files.
        fileprivate nonisolated static func makePreview(_ title: String, initials: String) -> ChatRow {
            let capabilities = ChatCapabilities(send: true, reply: true, react: true, attach: true)
            return ChatRow(
                key: title, title: title, kind: .direct, capabilities: capabilities, initials: initials,
                history: ChatHistory(sync: .default))
        }
    }
#endif
