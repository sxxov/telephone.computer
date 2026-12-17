import CoreClient
import DesignSystem
import Testing

@testable import Conversation

/// The reply to a message with suggestions, over the core's generated fake: what a tap on an option puts in the
/// composer, which message its Send and the composer's send reply to, what the sheet and the strip show, how Ask asks
/// and drops a late answer, and when the reply ends.
@MainActor struct ConversationReplyTests {
    @Test func aTapFillsAnEmptyComposerAndSendsNothing() {
        var core = FakeCoreAPI()
        core.onSend = { _ in
            Issue.record("a tap sent")
            return .queued(SendResponse.Queued(key: "new"))
        }
        let model = ConversationModel(core: core, chatKey: "chat")
        model.insert("Yes! 12:15?")
        #expect(model.composerText == "Yes! 12:15?")
    }

    @Test func aTapLeavesWordsThePersonTypedWhereTheyAre() {
        let model = ConversationModel(core: FakeCoreAPI(), chatKey: "chat")
        model.composerText = "Maybe"
        model.insert("Yes! 12:15?")
        #expect(model.composerText == "Maybe")
    }

    @Test func aTapReplacesAnEarlierTapsWordsButNotTheirEdit() {
        let model = ConversationModel(core: FakeCoreAPI(), chatKey: "chat")
        model.insert("Yes! 12:15?")
        model.insert("Can we do Friday?")
        #expect(model.composerText == "Can we do Friday?")
        model.composerText += " Please"
        model.insert("Yes! 12:15?")
        #expect(model.composerText == "Can we do Friday? Please")
    }

    @Test func anOptionsSendSendsItsWordsAndLeavesTheComposerAlone() async {
        let sent = Recorder<SendRequest>()
        var core = FakeCoreAPI()
        core.onSend = { request in
            sent.record(request)
            return .queued(SendResponse.Queued(key: "new"))
        }
        let model = ConversationModel(core: core, chatKey: "chat")
        model.composerText = "Maybe"
        await model.send("Yes! 12:15?", answering: Self.question.key)
        #expect(sent.all == [SendRequest(chatKey: "chat", text: "Yes! 12:15?")])
        #expect(model.composerText == "Maybe")
    }

    @Test func aSendWhileReplyingRepliesToTheMessageAndEndsTheReply() async {
        let sent = Recorder<SendRequest>()
        var core = FakeCoreAPI.makeChat(row: Self.question)
        core.onSend = { request in
            sent.record(request)
            return .queued(SendResponse.Queued(key: "new"))
        }
        let model = ConversationModel(core: core, chatKey: "chat")
        await model.observe()
        model.openReply(to: Self.question.key)
        model.insert("Yes! 12:15?")
        await model.send()
        #expect(sent.all == [SendRequest(chatKey: "chat", text: "Yes! 12:15?", replyToKey: Self.question.key)])
        #expect(model.reply == nil)
        #expect(model.composerText.isEmpty)
    }

    @Test func aRefusedSendKeepsTheReply() async {
        var core = FakeCoreAPI.makeChat(row: Self.question)
        core.onSend = { _ in .refused(SendResponse.Refused(reason: .tooLong)) }
        let model = ConversationModel(core: core, chatKey: "chat")
        await model.observe()
        model.openReply(to: Self.question.key)
        model.composerText = "On my way"
        await model.send()
        #expect(model.reply == ConversationModel.Reply(key: Self.question.key, shown: .sheet))
    }

    @Test func theSheetShowsTheRowsOptions() async {
        let model = ConversationModel(core: FakeCoreAPI.makeChat(row: Self.question), chatKey: "chat")
        await model.observe()
        model.openReply(to: Self.question.key)
        #expect(model.reply == ConversationModel.Reply(key: Self.question.key, shown: .sheet))
        #expect(model.replyRow == Self.question)
        #expect(model.replyOptions == Self.rowOptions)
    }

    @Test func askAsksOnceItsWordsHaveRestedForTheAskPause() async {
        let asked = Recorder<AskRequest>()
        let pauses = Recorder<Duration>()
        var core = FakeCoreAPI.makeChat(row: Self.question)
        core.onAsk = { request in
            asked.record(request)
            return .options(AskResponse.Options(options: Self.askOptions))
        }
        let model = ConversationModel(core: core, chatKey: "chat", pause: Self.makePause(recording: pauses))
        await model.observe()
        model.openReply(to: Self.question.key)
        model.askWords = "s"
        model.askWords = "say yes"
        await model.asking?.value
        #expect(asked.all == [AskRequest(chatKey: "chat", messageKey: Self.question.key, words: "say yes")])
        #expect(pauses.all.last == Tokens.Motion.askPause)
        #expect(model.replyOptions == Self.askOptions)
    }

    @Test func aLateAnswerForOlderWordsIsDropped() async {
        let older = Gate()
        let (started, start) = AsyncStream<Void>.makeStream()
        var core = FakeCoreAPI.makeChat(row: Self.question)
        core.onAsk = { request in
            guard request.words == "say no" else {
                return .options(AskResponse.Options(options: Self.askOptions))
            }
            start.yield()
            await older.wait()
            return .options(AskResponse.Options(options: Self.rowOptions))
        }
        let model = ConversationModel(core: core, chatKey: "chat", pause: Self.makePause())
        await model.observe()
        model.openReply(to: Self.question.key)
        model.askWords = "say no"
        let late = model.asking
        // A model that never asks ends its task at once, which ends this wait too, so the test fails rather than hangs.
        Task {
            await late?.value
            start.yield()
        }
        for await _ in started { break }
        model.askWords = "say yes"
        await model.asking?.value
        older.open()
        await late?.value
        #expect(model.replyOptions == Self.askOptions)
    }

    @Test func whileAskAnswersTheSheetShowsItsSlotsArriving() async {
        let answer = Gate()
        let (started, start) = AsyncStream<Void>.makeStream()
        var core = FakeCoreAPI.makeChat(row: Self.question)
        core.onAsk = { _ in
            start.yield()
            await answer.wait()
            return .options(AskResponse.Options(options: Self.askOptions))
        }
        let model = ConversationModel(core: core, chatKey: "chat", pause: Self.makePause())
        await model.observe()
        model.openReply(to: Self.question.key)
        model.askWords = "say yes"
        // A model that never asks ends its task at once, which ends this wait too, so the test fails rather than hangs.
        let asking = model.asking
        Task {
            await asking?.value
            start.yield()
        }
        for await _ in started { break }
        #expect(model.replyOptions == nil)
        answer.open()
        await model.asking?.value
        #expect(model.replyOptions == Self.askOptions)
    }

    @Test func shrinkingTheSheetLeavesTheStripWithTheOptionsCount() async {
        var core = FakeCoreAPI.makeChat(row: Self.question)
        core.onAsk = { _ in .options(AskResponse.Options(options: Self.askOptions)) }
        let model = ConversationModel(core: core, chatKey: "chat", pause: Self.makePause())
        await model.observe()
        model.openReply(to: Self.question.key)
        model.shrinkReply()
        #expect(model.reply == ConversationModel.Reply(key: Self.question.key, shown: .strip))
        #expect(model.replyCount == Self.rowOptions.count)
        model.growReply()
        model.askWords = "say yes"
        await model.asking?.value
        model.shrinkReply()
        #expect(model.replyCount == Self.askOptions.count)
    }

    @Test func onlyAnOpenSheetTakesOverFromItsRowsGroup() async {
        let model = ConversationModel(core: FakeCoreAPI.makeChat(row: Self.question), chatKey: "chat")
        await model.observe()
        #expect(model.sheetKey == nil)
        model.openReply(to: Self.question.key)
        #expect(model.sheetKey == Self.question.key)
        model.shrinkReply()
        #expect(model.sheetKey == nil)
        model.growReply()
        #expect(model.sheetKey == Self.question.key)
        model.endReply()
        #expect(model.sheetKey == nil)
    }

    @Test func closingTheStripEndsTheReply() async {
        let model = ConversationModel(core: FakeCoreAPI.makeChat(row: Self.question), chatKey: "chat")
        await model.observe()
        model.openReply(to: Self.question.key)
        model.askWords = "say yes"
        model.shrinkReply()
        model.endReply()
        #expect(model.reply == nil)
        #expect(model.askWords.isEmpty)
    }

    @Test func theReplyEndsWhenItsRowLosesItsSuggestions() async {
        var answered = Self.question
        answered.suggestions = nil
        #expect(await Self.makeReplyAfterUpdate([answered]) == nil)
    }

    @Test func theReplyEndsWhenItsRowLeavesTheWindow() async {
        #expect(await Self.makeReplyAfterUpdate([.makeSample("Newer")]) == nil)
    }

    @Test func theReplyStaysWhileItsRowKeepsItsSuggestions() async {
        var arriving = Self.question
        arriving.suggestions = .arriving
        let reply = await Self.makeReplyAfterUpdate([arriving])
        #expect(reply == ConversationModel.Reply(key: Self.question.key, shown: .sheet))
    }

    /// The reply opened on the question once its row is in, after the timeline next gives these rows.
    private static func makeReplyAfterUpdate(_ rows: [TimelineRow]) async -> ConversationModel.Reply? {
        let (timeline, updates) = AsyncThrowingStream<Observed<TimelineRow>, any Error>.makeStream()
        var core = FakeCoreAPI.makeChat()
        core.onObserveTimeline = { _ in timeline }
        let model = ConversationModel(core: core, chatKey: "chat")
        let observing = Task { await model.observe() }
        updates.yield(.snapshot([question]))
        while model.feed.rows.isEmpty { await Task.yield() }
        model.openReply(to: question.key)
        #expect(model.reply != nil)
        updates.yield(.snapshot(rows))
        updates.finish()
        await observing.value
        return model.reply
    }

    /// The question's options, from its row.
    private nonisolated static let rowOptions = ["Yes! 12:15 at the usual place?", "Can we push it to Friday instead?"]
        .map(ReplyOption.makeSample)
    /// A message with suggestions, as the core gives a flagged one.
    private static let question = TimelineRow.makeSample("Are we still on for lunch tomorrow?") {
        $0.suggestions = .ready(.init(options: rowOptions))
    }
    /// What Ask answers.
    private nonisolated static let askOptions = [
        "Yes, but after six", "Yes, if we can make it after six", "Six works, see you then",
    ].map(ReplyOption.makeSample)

    /// Ask's pause, ended at once unless its task was cancelled, keeping how long each was asked to be.
    private static func makePause(
        recording pauses: Recorder<Duration> = Recorder()
    ) -> @Sendable (Duration) async throws -> Void {
        { duration in
            pauses.record(duration)
            await Task.yield()
            try Task.checkCancellation()
        }
    }
}
