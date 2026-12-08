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
        model.composerText = "On my way"
        await model.send()
        #expect(sent.all == [SendRequest(chatKey: "chat", text: "On my way")])
        #expect(model.composerText.isEmpty)
        #expect(model.unsent == nil)
    }

    @Test func wordsTypedWhileASendWaitsOnTheCoreStayInTheField() async {
        let (started, start) = AsyncStream<Void>.makeStream()
        let (answer, answering) = AsyncStream<Void>.makeStream()
        var core = FakeCoreAPI()
        core.onSend = { _ in
            start.yield()
            for await _ in answer { break }
            return .queued(SendResponse.Queued(key: "new"))
        }
        let model = ConversationModel(core: core, chatKey: "chat")
        model.composerText = "On my way"
        let send = Task { await model.send() }
        for await _ in started { break }
        model.composerText += " now"
        answering.yield()
        await send.value
        #expect(model.composerText == " now")
    }

    @Test func aRefusedSendKeepsTheWordsAndSaysWhy() async {
        var core = FakeCoreAPI()
        core.onSend = { _ in .refused(SendResponse.Refused(reason: .tooLong)) }
        let model = ConversationModel(core: core, chatKey: "chat")
        model.composerText = "On my way"
        await model.send()
        #expect(model.composerText == "On my way")
        #expect(model.unsent == .refused(.tooLong))
    }

    @Test func aSendTheCoreDoesNotAnswerKeepsTheWords() async {
        var core = FakeCoreAPI()
        core.onSend = { _ in throw CoreAPIError.malformed("core.v1.SendResponse") }
        let model = ConversationModel(core: core, chatKey: "chat")
        model.composerText = "On my way"
        await model.send()
        #expect(model.composerText == "On my way")
        #expect(model.unsent == .failed)
    }

    @Test func theTimelineIsTheChatsNewestPage() async {
        let asked = Recorder<ObserveTimelineRequest>()
        let row = TimelineRow.makeSample("Are you still coming tonight?")
        var core = Self.makeCore(capabilities: ChatCapabilities(send: true))
        core.onObserveTimeline = { request in
            asked.record(request)
            return Self.makeStream(row)
        }
        let model = ConversationModel(core: core, chatKey: "chat")
        await model.observe()
        let page = UInt32(Tokens.Count.timelinePage)
        #expect(asked.all == [ObserveTimelineRequest(chatKey: "chat", limit: page)])
        #expect(model.feed.rows == [row])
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
        let row = TimelineRow.makeSample("Are you still coming tonight?")
        var core = FakeCoreAPI()
        core.onObserveChat = { request in
            makeStream(
                ChatRow(
                    key: request.chatKey, title: "Aisyah", kind: .direct, capabilities: capabilities, initials: "A",
                    history: ChatHistory(sync: .default)))
        }
        core.onObserveTimeline = { _ in makeStream(row) }
        return core
    }

    private nonisolated static func makeStream<Row>(_ row: Row) -> AsyncThrowingStream<Observed<Row>, any Error> {
        AsyncThrowingStream { stream in
            stream.yield(.snapshot([row]))
            stream.finish()
        }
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
