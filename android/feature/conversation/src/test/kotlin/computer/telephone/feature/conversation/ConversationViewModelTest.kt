package computer.telephone.feature.conversation

import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.compose.runtime.snapshots.Snapshot
import computer.telephone.core.client.AskRequest
import computer.telephone.core.client.AskResponse
import computer.telephone.core.client.ChatCapabilities
import computer.telephone.core.client.ChatHistory
import computer.telephone.core.client.ChatKind
import computer.telephone.core.client.ChatRow
import computer.telephone.core.client.FakeCoreAPI
import computer.telephone.core.client.HistorySync
import computer.telephone.core.client.ObserveChatRequest
import computer.telephone.core.client.ObserveTimelineRequest
import computer.telephone.core.client.Observed
import computer.telephone.core.client.SendRefusal
import computer.telephone.core.client.SendRequest
import computer.telephone.core.client.SendResponse
import computer.telephone.core.client.TimelineRow
import computer.telephone.design.system.Tokens
import computer.telephone.design.system.makeSampleOption
import computer.telephone.design.system.makeSampleRow
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import kotlinx.coroutines.withContext
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test
import kotlin.time.Duration.Companion.milliseconds

// One chat as the model holds it, over the generated fake: what it asks the core for, what its foot shows for what the
// source allows, and each send's outcome.
@OptIn(ExperimentalCoroutinesApi::class)
class ConversationViewModelTest {
    private val chat =
        ChatRow(
            key = "family",
            title = "Family",
            kind = ChatKind.GROUP,
            capabilities = ChatCapabilities(),
            history = ChatHistory(sync = HistorySync.DEFAULT),
        )
    private val rows = listOf(makeSampleRow("m1"), makeSampleRow("m2"))

    // A message with suggestions, as the core gives a flagged one, and its options; then what Ask answers.
    private val rowOptions =
        listOf("Yes! 12:15 at the usual place?", "Can we push it to Friday instead?").map(::makeSampleOption)
    private val question =
        makeSampleRow("Are we still on for lunch tomorrow?").copy(
            key = "question",
            suggestions = TimelineRow.Suggestions.Ready(rowOptions),
        )
    private val askOptions =
        listOf("Yes, but after six", "Yes, if we can make it after six", "Six works, see you then")
            .map(::makeSampleOption)
    private val core =
        FakeCoreAPI().apply {
            onObserveChat = { flowOf(Observed.Snapshot(listOf(chat))) }
            onObserveTimeline = { flowOf(Observed.Snapshot(rows)) }
        }

    // Main, and where the model decodes the timeline, both on the test's scheduler: with no thread of the model's own,
    // nothing a test starts runs on into the next one, after Main is reset. Decoding is queued, as Default's is, so
    // the model waits for the timeline's first update before the stream gives it.
    private val main = UnconfinedTestDispatcher()
    private val decoding = StandardTestDispatcher(main.scheduler)

    @Before
    fun runOnTheTestDispatcher() = Dispatchers.setMain(main)

    @After
    fun restoreMain() = Dispatchers.resetMain()

    @Test
    fun itObservesTheChatsRowAndItsNewestPage() =
        runTest {
            var askedChat: ObserveChatRequest? = null
            var askedTimeline: ObserveTimelineRequest? = null
            core.onObserveChat = { request -> flowOf(Observed.Snapshot(listOf(chat))).also { askedChat = request } }
            core.onObserveTimeline = { request -> flowOf(Observed.Snapshot(rows)).also { askedTimeline = request } }

            val model = ConversationViewModel(core, "family", decoding)
            val state = model.state.first { it.chat != null && it.rows != null }

            assertEquals(chat, state.chat)
            assertEquals(rows, state.rows)
            assertEquals(ObserveChatRequest("family"), askedChat)
            assertEquals(ObserveTimelineRequest("family", limit = Tokens.Count.timelinePage), askedTimeline)
        }

    @Test
    fun beforeTheChatsRowArrivesNeitherTheComposerNorTheReadOnlyLineShows() =
        runTest {
            core.onObserveChat = { flowOf(Observed.Snapshot(emptyList())) }

            val state = ConversationViewModel(core, "family", decoding).state.value

            assertEquals(Foot.Waiting, state.foot)
        }

    @Test
    fun aChatTheSourceTakesNoMessageInShowsTheReadOnlyLine() =
        runTest {
            val readOnly = chat.copy(capabilities = ChatCapabilities(attach = true))
            core.onObserveChat = { flowOf(Observed.Snapshot(listOf(readOnly))) }

            val state = ConversationViewModel(core, "family", decoding).state.first { it.chat != null }

            assertEquals(Foot.ReadOnly, state.foot)
        }

    @Test
    fun theComposerOffersAttachOnlyWhileTheChatTakesFiles() =
        runTest {
            val feet =
                listOf(ChatCapabilities(send = true, attach = true), ChatCapabilities(send = true)).map { allowed ->
                    core.onObserveChat = { flowOf(Observed.Snapshot(listOf(chat.copy(capabilities = allowed)))) }
                    ConversationViewModel(core, "family", decoding).state.first { it.chat != null }.foot
                }

            assertEquals(listOf(Foot.Composer(attach = true), Foot.Composer(attach = false)), feet)
        }

    @Test
    fun aFailedTimelineKeepsTheRowsItGaveAndSaysSo() =
        runTest {
            core.onObserveTimeline = {
                flow {
                    emit(Observed.Snapshot(rows))
                    error("the core stopped")
                }
            }

            val state = ConversationViewModel(core, "family", decoding).state.first { it.failed }

            assertEquals(rows, state.rows)
        }

    @Test
    fun aQueuedSendTakesItsWordsOutOfTheComposer() =
        runTest {
            var sent: SendRequest? = null
            core.onSend = { request -> SendResponse.Queued("new").also { sent = request } }
            val model = ConversationViewModel(core, "family", decoding)
            model.composer.setTextAndPlaceCursorAtEnd("Count me in")

            model.send()

            assertEquals(SendRequest("family", "Count me in"), sent)
            assertEquals("", model.composer.text.toString())
            assertNull(model.state.value.unsent)
        }

    @Test
    fun wordsTypedWhileTheCoreAnswersStayInTheComposer() =
        runTest {
            val model = ConversationViewModel(core, "family", decoding)
            core.onSend = {
                model.composer.edit { append(" and Ben") }
                SendResponse.Queued("new")
            }
            model.composer.setTextAndPlaceCursorAtEnd("Count me in")

            model.send()

            assertEquals(" and Ben", model.composer.text.toString())
        }

    @Test
    fun aRefusedSendKeepsItsWordsAndSaysWhy() =
        runTest {
            core.onSend = { SendResponse.Refused(SendRefusal.CHAT_READ_ONLY) }
            val model = ConversationViewModel(core, "family", decoding)
            model.composer.setTextAndPlaceCursorAtEnd("Count me in")

            model.send()

            assertEquals(Unsent.Refused(SendRefusal.CHAT_READ_ONLY), model.state.value.unsent)
            assertEquals("Count me in", model.composer.text.toString())
        }

    @Test
    fun aSendTheCoreDoesNotAnswerKeepsItsWordsAndSaysSo() =
        runTest {
            core.onSend = { error("the core stopped") }
            val model = ConversationViewModel(core, "family", decoding)
            model.composer.setTextAndPlaceCursorAtEnd("Count me in")

            model.send()

            assertEquals(Unsent.Failed, model.state.value.unsent)
            assertEquals("Count me in", model.composer.text.toString())
        }

    @Test
    fun aSecondTapWhileTheCoreAnswersSendsNothing() =
        runTest {
            val answer = CompletableDeferred<SendResponse>()
            var sends = 0
            core.onSend = {
                sends++
                answer.await()
            }
            val model = ConversationViewModel(core, "family", decoding)
            model.composer.setTextAndPlaceCursorAtEnd("Count me in")

            model.send()
            model.send()
            answer.complete(SendResponse.Queued("new"))

            assertEquals(1, sends)
        }

    @Test
    fun aTapFillsAnEmptyComposerAndSendsNothing() =
        runTest {
            core.onSend = { error("a tap sent") }
            val model = ConversationViewModel(core, "family", decoding)

            model.insert("Yes! 12:15?")

            assertEquals("Yes! 12:15?", model.composer.text.toString())
            assertNull(model.state.value.unsent)
        }

    @Test
    fun aTapLeavesWordsThePersonTypedWhereTheyAre() =
        runTest {
            val model = ConversationViewModel(core, "family", decoding)
            model.composer.setTextAndPlaceCursorAtEnd("Maybe")

            model.insert("Yes! 12:15?")

            assertEquals("Maybe", model.composer.text.toString())
        }

    @Test
    fun aTapReplacesAnEarlierTapsWordsButNotTheirEdit() =
        runTest {
            val model = ConversationViewModel(core, "family", decoding)

            model.insert("Yes! 12:15?")
            model.insert("Can we do Friday?")
            assertEquals("Can we do Friday?", model.composer.text.toString())
            model.composer.edit { append(" Please") }
            model.insert("Yes! 12:15?")

            assertEquals("Can we do Friday? Please", model.composer.text.toString())
        }

    @Test
    fun anOptionsSendSendsItsWordsAndLeavesTheComposerAlone() =
        runTest {
            var sent: SendRequest? = null
            core.onSend = { request -> SendResponse.Queued("new").also { sent = request } }
            val model = ConversationViewModel(core, "family", decoding)
            model.composer.setTextAndPlaceCursorAtEnd("Maybe")

            model.sendOption("Yes! 12:15?", question.key)

            assertEquals(SendRequest("family", "Yes! 12:15?"), sent)
            assertEquals("Maybe", model.composer.text.toString())
        }

    @Test
    fun aSendWhileReplyingRepliesToTheMessageAndEndsTheReply() =
        runTest {
            var sent: SendRequest? = null
            core.onSend = { request -> SendResponse.Queued("new").also { sent = request } }
            val model = openReplyOnTheQuestion()
            model.insert("Yes! 12:15?")

            model.send()

            assertEquals(SendRequest("family", "Yes! 12:15?", replyToKey = question.key), sent)
            assertNull(model.state.value.reply)
            assertEquals("", model.composer.text.toString())
        }

    @Test
    fun aRefusedSendKeepsTheReply() =
        runTest {
            core.onSend = { SendResponse.Refused(SendRefusal.TOO_LONG) }
            val model = openReplyOnTheQuestion()
            model.composer.setTextAndPlaceCursorAtEnd("Count me in")

            model.send()

            assertEquals(Reply(question.key, Reply.Shown.SHEET), model.state.value.reply)
        }

    @Test
    fun theSheetShowsTheRowsOptions() =
        runTest {
            val state = openReplyOnTheQuestion().state.value

            assertEquals(Reply(question.key, Reply.Shown.SHEET), state.reply)
            assertEquals(question, state.replyRow)
            assertEquals(rowOptions, state.replyOptions)
        }

    @Test
    fun askAsksOnceItsWordsHaveRestedForTheAskPause() =
        runTest {
            val asked = mutableListOf<AskRequest>()
            core.onAsk = { request -> AskResponse.Options(askOptions).also { asked += request } }
            val model = openReplyOnTheQuestion()

            enterAsk(model, "s")
            advanceTimeBy(Tokens.Motion.askPause / 2)
            enterAsk(model, "say yes")
            advanceTimeBy(Tokens.Motion.askPause - 1.milliseconds)
            assertEquals(emptyList<AskRequest>(), asked)
            advanceUntilIdle()

            assertEquals(listOf(AskRequest("family", question.key, words = "say yes")), asked)
            assertEquals(askOptions, model.state.value.replyOptions)
        }

    @Test
    fun aLateAnswerForOlderWordsIsDropped() =
        runTest {
            val older = CompletableDeferred<Unit>()
            core.onAsk = { request ->
                if (request.words == "say no") {
                    withContext(NonCancellable) { older.await() }
                    AskResponse.Options(rowOptions)
                } else {
                    AskResponse.Options(askOptions)
                }
            }
            val model = openReplyOnTheQuestion()

            enterAsk(model, "say no")
            advanceUntilIdle()
            enterAsk(model, "say yes")
            advanceUntilIdle()
            older.complete(Unit)
            advanceUntilIdle()

            assertEquals(askOptions, model.state.value.replyOptions)
        }

    @Test
    fun whileAskAnswersTheSheetShowsItsSlotsArriving() =
        runTest {
            val answer = CompletableDeferred<AskResponse>()
            core.onAsk = { answer.await() }
            val model = openReplyOnTheQuestion()

            enterAsk(model, "say yes")
            advanceUntilIdle()
            assertEquals(Asked.Asking, model.state.value.asked)
            assertNull(model.state.value.replyOptions)
            answer.complete(AskResponse.Options(askOptions))
            advanceUntilIdle()

            assertEquals(askOptions, model.state.value.replyOptions)
        }

    @Test
    fun shrinkingTheSheetLeavesTheStripWithTheOptionsCount() =
        runTest {
            core.onAsk = { AskResponse.Options(askOptions) }
            val model = openReplyOnTheQuestion()

            model.showReply(Reply.Shown.STRIP)
            assertEquals(Reply(question.key, Reply.Shown.STRIP), model.state.value.reply)
            assertEquals(rowOptions.size, model.state.value.replyCount)
            model.showReply(Reply.Shown.SHEET)
            enterAsk(model, "say yes")
            advanceUntilIdle()
            model.showReply(Reply.Shown.STRIP)

            assertEquals(askOptions.size, model.state.value.replyCount)
        }

    @Test
    fun onlyAnOpenSheetTakesOverFromItsRowsGroup() =
        runTest {
            val model = openReplyOnTheQuestion()
            assertEquals(question.key, model.state.value.sheetKey)

            model.showReply(Reply.Shown.STRIP)
            assertNull(model.state.value.sheetKey)

            model.showReply(Reply.Shown.SHEET)
            assertEquals(question.key, model.state.value.sheetKey)

            model.endReply()
            assertNull(model.state.value.sheetKey)
        }

    @Test
    fun closingTheStripEndsTheReply() =
        runTest {
            val model = openReplyOnTheQuestion()
            enterAsk(model, "say yes")
            model.showReply(Reply.Shown.STRIP)

            model.endReply()

            assertNull(model.state.value.reply)
            assertEquals("", model.ask.text.toString())
        }

    @Test
    fun theReplyEndsWhenItsRowLosesItsSuggestions() =
        runTest {
            val reply = makeReplyAfterUpdate(listOf(question.copy(suggestions = null)))

            assertNull(reply)
        }

    @Test
    fun theReplyEndsWhenItsRowLeavesTheWindow() =
        runTest {
            val reply = makeReplyAfterUpdate(listOf(makeSampleRow("Newer").copy(key = "newer")))

            assertNull(reply)
        }

    @Test
    fun theReplyStaysWhileItsRowKeepsItsSuggestions() =
        runTest {
            val reply = makeReplyAfterUpdate(listOf(question.copy(suggestions = TimelineRow.Suggestions.Arriving)))

            assertEquals(Reply(question.key, Reply.Shown.SHEET), reply)
        }

    // A model whose timeline holds the question, with the reply sheet open on it.
    private suspend fun openReplyOnTheQuestion(): ConversationViewModel {
        core.onObserveTimeline = { flowOf(Observed.Snapshot(listOf(question))) }
        val model = ConversationViewModel(core, "family", decoding)
        model.state.first { it.rows != null }
        model.openReply(question.key)
        return model
    }

    // The reply opened on the question once its row is in, after the timeline next gives these rows.
    private suspend fun makeReplyAfterUpdate(rows: List<TimelineRow>): Reply? {
        val timeline = Channel<Observed<TimelineRow>>(Channel.UNLIMITED)
        core.onObserveTimeline = { timeline.receiveAsFlow() }
        val model = ConversationViewModel(core, "family", decoding)
        timeline.send(Observed.Snapshot(listOf(question)))
        model.state.first { it.rows == listOf(question) }
        model.openReply(question.key)
        assertNotNull(model.state.value.reply)
        timeline.send(Observed.Snapshot(rows))
        return model.state.first { it.rows == rows }.reply
    }

    // Types words into the reply sheet's Ask field, as the person does: Compose hears of the edit once it is applied.
    private fun TestScope.enterAsk(
        model: ConversationViewModel,
        words: String,
    ) {
        model.ask.setTextAndPlaceCursorAtEnd(words)
        Snapshot.sendApplyNotifications()
        testScheduler.runCurrent()
    }

    @Test
    fun clearingWhyASendFailedLeavesNothingUnsent() =
        runTest {
            core.onSend = { SendResponse.Refused(SendRefusal.TOO_LONG) }
            val model = ConversationViewModel(core, "family", decoding)
            model.composer.setTextAndPlaceCursorAtEnd("Count me in")
            model.send()

            model.clearUnsent()

            assertNull(model.state.value.unsent)
        }
}
