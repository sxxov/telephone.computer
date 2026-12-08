import CoreClient
import DesignSystem
import SwiftUI

/// ConversationScreen is one chat (Route.conversation): its bar, its timeline, and the composer, or the line that says
/// the source takes no message here (RFC 6.4). It is pushed on the app's stack, whose bar it fills.
public struct ConversationScreen: View {
    @State private var model: ConversationModel
    private let onAttach: (() -> Void)?

    /// onAttach opens the attachment picker. Attach is drawn only while the chat takes files and there is a picker.
    public init(core: any CoreAPI, chatKey: String, onAttach: (() -> Void)? = nil) {
        _model = State(initialValue: ConversationModel(core: core, chatKey: chatKey))
        self.onAttach = onAttach
    }

    public var body: some View {
        ConversationColumn {
            CollectionTimeline(feed: model.feed) { row in
                Bubble(row, time: row.sentAt.formatted(date: .omitted, time: .shortened))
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
                text: $model.text, onAttach: attach ? onAttach : nil,
                onSend: { Task { await model.send() } }
            )
            .padding(.bottom, Tokens.Space.x2)
        case .readOnly:
            // A bar the width of the screen, as the source draws it, so the words keep the most room per line.
            Text("You can't send messages to this chat")
                .font(Tokens.Typography.supporting)
                .foregroundStyle(.textSecondary)
                .multilineTextAlignment(.center)
                .frame(maxWidth: .infinity)
                .padding(.horizontal, Tokens.Layout.screenMarginList)
                .padding(.vertical, Tokens.Space.x3)
                .background(.surfaceBarConversation, ignoresSafeAreaEdges: .bottom)
        }
    }

    private var isUnsentShown: Binding<Bool> {
        Binding(get: { model.unsent != nil }, set: { if !$0 { model.unsent = nil } })
    }
}

extension ConversationModel.Unsent {
    /// What the alert says to the person whose words stayed in the composer.
    var explanation: String {
        switch self {
        case .refused(.chatReadOnly): "You can't send messages to this chat."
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
            core.onObserveChat = { _ in .makeStream(.makePreview("Aisyah", initials: "A")) }
            core.onObserveTimeline = { _ in AsyncThrowingStream { _ in } }
            return NavigationStack { ConversationScreen(core: core, chatKey: "aisyah", onAttach: {}) }
        }
    }

    /// A chat shorter than its room, which opens at its top.
    public struct ConversationScreenShortChat: View {
        public init() {}

        public var body: some View {
            var core = FakeCoreAPI()
            core.onObserveChat = { _ in .makeStream(.makePreview("Aisyah", initials: "A")) }
            core.onObserveTimeline = { _ in
                .makeStream(
                    TimelineRow.makePreviews([
                        ("Aisyah", "Are you still coming tonight?"),
                        ("", "Yes! Leaving work now"),
                        ("", "Should I bring anything?"),
                        ("Aisyah", "Just yourself. And maybe some ice"),
                    ]))
            }
            return NavigationStack { ConversationScreen(core: core, chatKey: "aisyah", onAttach: {}) }
        }
    }

    /// A chat whose stream failed after its first page.
    public struct ConversationScreenFailed: View {
        public init() {}

        public var body: some View {
            var core = FakeCoreAPI()
            core.onObserveChat = { _ in .makeStream(.makePreview("Aisyah", initials: "A")) }
            core.onObserveTimeline = { _ in
                AsyncThrowingStream { $0.finish(throwing: CoreAPIError.malformed("core.v1.ObserveTimelineResponse")) }
            }
            return NavigationStack { ConversationScreen(core: core, chatKey: "aisyah", onAttach: {}) }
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

        fileprivate nonisolated static func makeStream<Row>(_ row: Row) -> Self where Element == Observed<Row> {
            makeStream([row])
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

    extension TimelineRow {
        /// Rows of text, oldest first, each from its sender (empty for the person's own), joined into runs as the core
        /// joins them: a sender's messages in a row. Every row has one time, so the images stay the same day to day.
        fileprivate nonisolated static func makePreviews(_ messages: [PreviewMessage]) -> [TimelineRow] {
            let senders = messages.map(\.sender)
            let before = [nil] + senders.dropLast().map(Optional.some)
            let after = senders.dropFirst().map(Optional.some) + [nil]
            return messages.enumerated().map { index, message in
                let fromMe = message.sender.isEmpty
                let run: RunPosition =
                    switch (before[index] == message.sender, after[index] == message.sender) {
                    case (false, false): .alone
                    case (false, true): .first
                    case (true, true): .middle
                    case (true, false): .last
                    }
                return TimelineRow(
                    key: "\(index)", fromMe: fromMe,
                    text: message.text, sentAt: Date(timeIntervalSince1970: 0), status: .read, quote: .empty,
                    memory: .noMemoryMark, run: run,
                    summary: MessageSummary(
                        senderName: message.sender, fromMe: fromMe, text: message.text, mediaKind: .noMediaKind),
                    opensDay: index == 0)
            }
        }
    }

    /// A message of a preview: its sender, empty for the person's own, and its words.
    private typealias PreviewMessage = (sender: String, text: String)
#endif
