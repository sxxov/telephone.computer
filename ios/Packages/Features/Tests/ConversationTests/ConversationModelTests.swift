import CoreClient
import DesignSystem
import Synchronization
import Testing

@testable import Conversation

/// The conversation's model over the core's generated fake: what it asks the core for, how a send's outcome lands in
/// the composer, and which foot the chat's capabilities give.
@MainActor struct ConversationModelTests {
    @Test func aQueuedSendTakesTheWordsToTheChatAndClearsTheField() async {
        let sent = Recorder<SendRequest>()
        var core = FakeCoreAPI()
        core.onSend = { request in
            sent.record(request)
            return .queued(SendResponse.Queued(key: "new"))
        }
        let model = ConversationModel(core: core, chatKey: "chat")
        model.text = "On my way"
        await model.send()
        #expect(sent.all == [SendRequest(chatKey: "chat", text: "On my way")])
        #expect(model.text.isEmpty)
        #expect(model.unsent == nil)
    }

    @Test func aRefusedSendKeepsTheWordsAndSaysWhy() async {
        var core = FakeCoreAPI()
        core.onSend = { _ in .refused(SendResponse.Refused(reason: .tooLong)) }
        let model = ConversationModel(core: core, chatKey: "chat")
        model.text = "On my way"
        await model.send()
        #expect(model.text == "On my way")
        #expect(model.unsent == .refused(.tooLong))
    }

    @Test func aSendTheCoreDoesNotAnswerKeepsTheWords() async {
        var core = FakeCoreAPI()
        core.onSend = { _ in throw CoreAPIError.malformed("core.v1.SendResponse") }
        let model = ConversationModel(core: core, chatKey: "chat")
        model.text = "On my way"
        await model.send()
        #expect(model.text == "On my way")
        #expect(model.unsent == .failed)
    }

    @Test func theTimelineIsTheChatsNewestPage() async {
        let asked = Recorder<ObserveTimelineRequest>()
        var core = Self.makeCore(capabilities: ChatCapabilities(send: true))
        core.onObserveTimeline = { request in
            asked.record(request)
            return Self.makeStream(Self.makeRow())
        }
        let model = ConversationModel(core: core, chatKey: "chat")
        await model.observe()
        let page = UInt32(Tokens.Count.timelinePage)
        #expect(asked.all == [ObserveTimelineRequest(chatKey: "chat", limit: page)])
        #expect(model.feed.rows.map(\.key) == ["row"])
        #expect(!model.failed)
    }

    @Test func theFootWaitsOnTheChatsRow() {
        let model = ConversationModel(core: FakeCoreAPI(), chatKey: "chat")
        #expect(model.foot == .waiting)
    }

    @Test func aChatThatTakesNoMessageShowsTheReadOnlyLine() async {
        let core = Self.makeCore(capabilities: ChatCapabilities(attach: true))
        let model = ConversationModel(core: core, chatKey: "chat")
        await model.observe()
        #expect(model.foot == .readOnly)
    }

    @Test func attachShowsOnlyWhileTheChatTakesFiles() async {
        let files = ConversationModel(
            core: Self.makeCore(capabilities: ChatCapabilities(send: true, attach: true)), chatKey: "chat")
        await files.observe()
        #expect(files.foot == .composer(attach: true))
        let text = ConversationModel(
            core: Self.makeCore(capabilities: ChatCapabilities(send: true)), chatKey: "chat")
        await text.observe()
        #expect(text.foot == .composer(attach: false))
    }

    /// A core whose chat has these capabilities and whose timeline holds one row, each stream ending after a snapshot.
    private static func makeCore(capabilities: ChatCapabilities) -> FakeCoreAPI {
        var core = FakeCoreAPI()
        core.onObserveChat = { request in
            makeStream(
                ChatRow(
                    key: request.chatKey, title: "Aisyah", kind: .direct, capabilities: capabilities, initials: "A",
                    history: ChatHistory(sync: .default)))
        }
        core.onObserveTimeline = { _ in makeStream(makeRow()) }
        return core
    }

    private nonisolated static func makeStream<Row>(_ row: Row) -> AsyncThrowingStream<Observed<Row>, any Error> {
        AsyncThrowingStream { stream in
            stream.yield(.snapshot([row]))
            stream.finish()
        }
    }

    private nonisolated static func makeRow() -> TimelineRow {
        TimelineRow(
            key: "row", text: "Are you still coming tonight?", sentAt: .now, status: .read, quote: .empty,
            memory: .noMemoryMark, run: .alone,
            summary: MessageSummary(text: "Are you still coming tonight?", mediaKind: .noMediaKind))
    }
}

/// Recorder keeps what the fake core was asked, in order, from whichever task asked it.
private final class Recorder<Request: Sendable>: Sendable {
    private let requests = Mutex<[Request]>([])

    var all: [Request] { requests.withLock { $0 } }

    func record(_ request: Request) {
        requests.withLock { $0.append(request) }
    }
}
