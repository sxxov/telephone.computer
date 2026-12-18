import CoreClient
import DesignSystem
import SwiftUI

/// The read-only line and a send refused for it say the same words.
private let readOnlySentence = "You can't send messages to this chat."
/// The failed state says the same words alone and in the foot.
private let stoppedSentence = "This chat stopped updating"

/// ConversationScreen is one chat (Route.conversation): its bar, its timeline, and the composer, or the line that says
/// the source takes no message here (RFC 6.4). It is pushed on the app's stack, whose bar it fills. A message with
/// suggestions draws its group in its cell; the reply sheet, or the strip it shrinks to, stands over the composer while
/// the person replies to one, as the model holds it. Once a stream fails, the failure never shares pixels with a row:
/// with rows, it is a callout of its own above the foot, where the newest rows end, which the timeline keeps clear of
/// as it does the composer; with none, it stands alone in the middle.
public struct ConversationScreen: View {
    @State private var model: ConversationModel
    /// The calendar a message's time and day are read in.
    @Environment(\.personCalendar) private var calendar
    private let onAttach: (() -> Void)?

    /// onAttach opens the attachment picker. Attach is drawn only while the chat takes files and there is a picker.
    public init(core: any CoreAPI, chatKey: String, onAttach: (() -> Void)? = nil) {
        self.init(model: ConversationModel(core: core, chatKey: chatKey), onAttach: onAttach)
    }

    /// A screen over a model made elsewhere, as a preview makes one already replying.
    init(model: ConversationModel, onAttach: (() -> Void)? = nil) {
        _model = State(initialValue: model)
        self.onAttach = onAttach
    }

    public var body: some View {
        ConversationColumn {
            CollectionTimeline(feed: model.feed) { row in
                // Only a row that opens a day draws its day, so the others format none.
                let day = row.opensDay ? row.sentAt.formatDay(relativeTo: .now, in: calendar) : ""
                TimelineCell(
                    row, time: row.sentAt.formatTime(in: calendar), day: day,
                    reply: ReplyActions(
                        onInsert: { model.insert($0) },
                        onSend: { words in Task { await model.send(words, answering: row.key) } },
                        onMore: { model.openReply(to: row.key) }),
                    sheetOpen: model.sheetKey == row.key)
            }
        } reply: {
            ContentSwitch(model.reply, motion: .rise) { reply in
                if let reply, let row = model.replyRow {
                    replyView(reply.shown, row: row)
                }
            }
        } composer: {
            VStack(spacing: 0) {
                ContentSwitch(model.failed && !model.feed.rows.isEmpty) { failedWithRows in
                    if failedWithRows {
                        Callout(tone: .warning, symbol: "exclamationmark.triangle", message: stoppedSentence)
                            .padding(.horizontal, Tokens.Layout.screenMarginList)
                            .padding(.bottom, Tokens.Space.x2)
                    }
                }
                foot
            }
        }
        .background(.surfaceConversationCanvas)
        .overlay {
            if model.failed && model.feed.rows.isEmpty {
                ContentUnavailableView(stoppedSentence, systemImage: "exclamationmark.triangle")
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

    /// The reply sheet on the message replied to, or the strip it has shrunk to.
    @ViewBuilder private func replyView(_ shown: ConversationModel.ReplyShown, row: TimelineRow) -> some View {
        switch shown {
        case .sheet:
            ReplySheet(
                message: row, time: row.sentAt.formatTime(in: calendar), options: model.replyOptions,
                ask: $model.askWords, onPick: { model.insert($0.text) }, onCollapse: { model.shrinkReply() })
        case .strip:
            ReplyStrip(
                quote: row.summary, suggestions: model.replyCount, onOpen: { model.growReply() },
                onClose: { model.endReply() })
        }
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
            .padding(.bottom, Composer.bottomInset)
        case .readOnly:
            FootLine(readOnlySentence)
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
        case .refused(.chatReadOnly): readOnlySentence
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

    /// A chat shorter than its room, which opens at its top, under its one day's chip.
    public struct ConversationScreenShortChat: View {
        public init() {}

        public var body: some View {
            // A day of an earlier year, so its chip says the same date with its year on whatever day it is drawn.
            let day = ISO8601DateFormatter().date(from: "2025-11-08T09:00:00Z")!
            let rows = [
                TimelineRow.makeSample("Are you still coming tonight?") { $0.opensDay = true },
                .makeSample("Yes! Leaving work now", fromMe: true, run: .first),
                .makeSample("Should I bring anything?", fromMe: true, run: .last),
                .makeSample("Just yourself. And maybe some ice"),
            ].map { row in
                var sent = row
                sent.sentAt = day
                return sent
            }
            var core = FakeCoreAPI()
            core.onObserveChat = { _ in .makeStream([.makePreview("Aisyah", initials: "A")]) }
            core.onObserveTimeline = { _ in .makeStream(rows) }
            return NavigationStack { ConversationScreen(core: core, chatKey: "aisyah") }
        }
    }

    /// A message with suggestions in a chat: their group in its bubble's place, the first option with its Send.
    public struct ConversationScreenSuggestions: View {
        public init() {}

        public var body: some View {
            NavigationStack { ConversationScreen(model: makeSuggestionsModel()) }
        }
    }

    /// The reply sheet open on the message, over the composer.
    public struct ConversationScreenReplySheet: View {
        public init() {}

        public var body: some View {
            let model = makeSuggestionsModel()
            model.openReply(to: question.key)
            return NavigationStack { ConversationScreen(model: model) }
        }
    }

    /// The sheet shrunk into the strip, with the options' count, and the first option's words in the composer.
    public struct ConversationScreenReplyStrip: View {
        public init() {}

        public var body: some View {
            let model = makeSuggestionsModel()
            model.openReply(to: question.key)
            model.shrinkReply()
            model.insert(lunchWords[0])
            return NavigationStack { ConversationScreen(model: model) }
        }
    }

    /// The question the suggestion samples answer, and its options.
    private let lunchWords = [
        "Yes! 12:15 at the usual place?", "Can we push it to Friday instead?",
        "Yes, I'll book the place near the station",
    ]
    private let question = TimelineRow.makeSample("Are we still on for lunch tomorrow?") {
        $0.key = "question"
        $0.summary.senderName = "Aisyah"
        $0.suggestions = .makeSample(lunchWords)
    }

    /// A model of a short chat whose newest message has suggestions, all of one earlier day, so its chip says the same
    /// date with its year on whatever day it is drawn.
    private func makeSuggestionsModel() -> ConversationModel {
        let day = ISO8601DateFormatter().date(from: "2025-11-08T09:00:00Z")!
        let rows = [
            TimelineRow.makeSample("Morning! Are you around this week?") {
                $0.key = "morning"
                $0.summary.senderName = "Aisyah"
                $0.opensDay = true
            },
            .makeSample("Mostly, yes", fromMe: true) { $0.key = "reply" },
            question,
        ].map { row in
            var sent = row
            sent.sentAt = day
            return sent
        }
        var core = FakeCoreAPI()
        core.onObserveChat = { _ in .makeStream([.makePreview("Aisyah", initials: "A")]) }
        core.onObserveTimeline = { _ in .makeStream(rows) }
        return ConversationModel(core: core, chatKey: "aisyah")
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

    /// A group chat that fills its room whose streams failed after its first page: the rows it gave, and the failure
    /// above the composer, below the newest of them.
    public struct ConversationScreenFailedWithRows: View {
        public init() {}

        public var body: some View {
            let rows = makeFamilyRows()
            var core = FakeCoreAPI()
            core.onObserveChat = { _ in .makeStream([.makePreview("Family", initials: "F", kind: .group)]) }
            core.onObserveTimeline = { _ in
                AsyncThrowingStream {
                    $0.yield(.snapshot(rows))
                    $0.finish(throwing: CoreAPIError.malformed("core.v1.ObserveTimelineResponse"))
                }
            }
            return NavigationStack { ConversationScreen(core: core, chatKey: "family") }
        }
    }

    /// The newest of a family's group chat, as many as fill the room at the default text size with none under the bar,
    /// all of one earlier day, so its chip says the same date with its year on whatever day it is drawn.
    private func makeFamilyRows() -> [TimelineRow] {
        let day = ISO8601DateFormatter().date(from: "2025-11-08T18:00:00Z")!
        return [
            TimelineRow.makeSample("Does anyone have the big folding table? Ours broke at the barbecue") {
                $0.senderName = "Grace"
                $0.opensDay = true
            },
            .makeSample("It's in the garage, I'll get it out on Friday") { $0.senderName = "Dad" },
            .makeSample("Thank you!") { $0.senderName = "Grace" },
            .makeSample("Remember it's Grandma's birthday the week after, so let's plan a card") {
                $0.senderName = "Mum"
            },
            .makeSample("I can pick one up on my way", fromMe: true),
            .makeSample("Let's all sign it on Saturday") { $0.senderName = "Daniel" },
            .makeSample("Good idea") { $0.senderName = "Mum" },
        ].map { row in
            var sent = row
            sent.sentAt = day
            return sent
        }
    }

    #Preview("Waiting") { ConversationScreenWaiting() }
    #Preview("ShortChat") { ConversationScreenShortChat() }
    #Preview("Failed") { ConversationScreenFailed() }
    #Preview("FailedWithRows") { ConversationScreenFailedWithRows() }
    #Preview("Suggestions") { ConversationScreenSuggestions() }
    #Preview("ReplySheet") { ConversationScreenReplySheet() }
    #Preview("ReplyStrip") { ConversationScreenReplyStrip() }

    extension AsyncThrowingStream where Failure == any Error {
        /// A stream whose first update is a snapshot of rows, and which then stays open as the core's does.
        fileprivate nonisolated static func makeStream<Row>(_ rows: [Row]) -> Self where Element == Observed<Row> {
            AsyncThrowingStream { $0.yield(.snapshot(rows)) }
        }
    }

    extension ChatRow {
        /// A chat, with one person unless kind says otherwise, whose source lets them send to it, with files.
        fileprivate nonisolated static func makePreview(
            _ title: String, initials: String, kind: ChatKind = .direct
        ) -> ChatRow {
            let capabilities = ChatCapabilities(send: true, reply: true, react: true, attach: true)
            return ChatRow(
                key: title, title: title, kind: kind, capabilities: capabilities, initials: initials,
                history: ChatHistory(sync: .default))
        }
    }
#endif
