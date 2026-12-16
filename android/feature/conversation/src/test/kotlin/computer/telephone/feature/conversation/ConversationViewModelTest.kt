package computer.telephone.feature.conversation

import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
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
import computer.telephone.design.system.Tokens
import computer.telephone.design.system.makeSampleRow
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test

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
    private val core =
        FakeCoreAPI().apply {
            onObserveChat = { flowOf(Observed.Snapshot(listOf(chat))) }
            onObserveTimeline = { flowOf(Observed.Snapshot(rows)) }
        }

    @Before
    fun runOnTheTestDispatcher() = Dispatchers.setMain(UnconfinedTestDispatcher())

    @After
    fun restoreMain() = Dispatchers.resetMain()

    @Test
    fun itObservesTheChatsRowAndItsNewestPage() =
        runTest {
            var askedChat: ObserveChatRequest? = null
            var askedTimeline: ObserveTimelineRequest? = null
            core.onObserveChat = { request -> flowOf(Observed.Snapshot(listOf(chat))).also { askedChat = request } }
            core.onObserveTimeline = { request -> flowOf(Observed.Snapshot(rows)).also { askedTimeline = request } }

            val state = ConversationViewModel(core, "family").state.first { it.chat != null && it.rows != null }

            assertEquals(chat, state.chat)
            assertEquals(rows, state.rows)
            assertEquals(ObserveChatRequest("family"), askedChat)
            assertEquals(ObserveTimelineRequest("family", limit = Tokens.Count.timelinePage), askedTimeline)
        }

    @Test
    fun beforeTheChatsRowArrivesNeitherTheComposerNorTheReadOnlyLineShows() =
        runTest {
            core.onObserveChat = { flowOf(Observed.Snapshot(emptyList())) }

            val state = ConversationViewModel(core, "family").state.value

            assertEquals(Foot.Waiting, state.foot)
        }

    @Test
    fun aChatTheSourceTakesNoMessageInShowsTheReadOnlyLine() =
        runTest {
            val readOnly = chat.copy(capabilities = ChatCapabilities(attach = true))
            core.onObserveChat = { flowOf(Observed.Snapshot(listOf(readOnly))) }

            val state = ConversationViewModel(core, "family").state.first { it.chat != null }

            assertEquals(Foot.ReadOnly, state.foot)
        }

    @Test
    fun theComposerOffersAttachOnlyWhileTheChatTakesFiles() =
        runTest {
            val feet =
                listOf(ChatCapabilities(send = true, attach = true), ChatCapabilities(send = true)).map { allowed ->
                    core.onObserveChat = { flowOf(Observed.Snapshot(listOf(chat.copy(capabilities = allowed)))) }
                    ConversationViewModel(core, "family").state.first { it.chat != null }.foot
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

            val state = ConversationViewModel(core, "family").state.first { it.failed }

            assertEquals(rows, state.rows)
        }

    @Test
    fun aQueuedSendTakesItsWordsOutOfTheComposer() =
        runTest {
            var sent: SendRequest? = null
            core.onSend = { request -> SendResponse.Queued("new").also { sent = request } }
            val model = ConversationViewModel(core, "family")
            model.composer.setTextAndPlaceCursorAtEnd("Count me in")

            model.send()

            assertEquals(SendRequest("family", "Count me in"), sent)
            assertEquals("", model.composer.text.toString())
            assertNull(model.state.value.unsent)
        }

    @Test
    fun wordsTypedWhileTheCoreAnswersStayInTheComposer() =
        runTest {
            val model = ConversationViewModel(core, "family")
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
            val model = ConversationViewModel(core, "family")
            model.composer.setTextAndPlaceCursorAtEnd("Count me in")

            model.send()

            assertEquals(Unsent.Refused(SendRefusal.CHAT_READ_ONLY), model.state.value.unsent)
            assertEquals("Count me in", model.composer.text.toString())
        }

    @Test
    fun aSendTheCoreDoesNotAnswerKeepsItsWordsAndSaysSo() =
        runTest {
            core.onSend = { error("the core stopped") }
            val model = ConversationViewModel(core, "family")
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
            val model = ConversationViewModel(core, "family")
            model.composer.setTextAndPlaceCursorAtEnd("Count me in")

            model.send()
            model.send()
            answer.complete(SendResponse.Queued("new"))

            assertEquals(1, sends)
        }

    @Test
    fun clearingWhyASendFailedLeavesNothingUnsent() =
        runTest {
            core.onSend = { SendResponse.Refused(SendRefusal.TOO_LONG) }
            val model = ConversationViewModel(core, "family")
            model.composer.setTextAndPlaceCursorAtEnd("Count me in")
            model.send()

            model.clearUnsent()

            assertNull(model.state.value.unsent)
        }
}
