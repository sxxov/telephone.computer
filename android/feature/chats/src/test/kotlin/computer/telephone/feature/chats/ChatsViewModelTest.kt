package computer.telephone.feature.chats

import computer.telephone.core.client.ChatKind
import computer.telephone.core.client.FakeCoreAPI
import computer.telephone.core.client.InboxFilter
import computer.telephone.core.client.InboxPreview
import computer.telephone.core.client.InboxRow
import computer.telephone.core.client.ObserveInboxRequest
import computer.telephone.core.client.Observed
import computer.telephone.core.client.RowChange
import computer.telephone.design.system.Tokens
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
import org.junit.Before
import org.junit.Test

// The inbox the model holds, over the generated fake: what it asks the core for, and each update applied.
@OptIn(ExperimentalCoroutinesApi::class)
class ChatsViewModelTest {
    private val aisyah = makeRow("a", "Aisyah")
    private val family = makeRow("b", "Family")

    @Before
    fun runOnTheTestDispatcher() = Dispatchers.setMain(UnconfinedTestDispatcher())

    @After
    fun restoreMain() = Dispatchers.resetMain()

    @Test
    fun itAsksForOnePageOfEveryChatAndAppliesAMoveToTheTop() =
        runTest {
            val core = FakeCoreAPI()
            var asked: ObserveInboxRequest? = null
            core.onObserveInbox = { request ->
                asked = request
                flowOf(
                    Observed.Snapshot(listOf(aisyah, family)),
                    Observed.Changes(emptyList(), listOf(RowChange.Move(key = "b"))),
                )
            }

            val model = ChatsViewModel(core)

            assertEquals(listOf(family, aisyah), model.state.first { it.rows == listOf(family, aisyah) }.rows)
            assertEquals(ObserveInboxRequest(InboxFilter.ALL, limit = Tokens.Count.inboxPage), asked)
        }

    @Test
    fun aFailedStreamKeepsItsRowsAndSaysSo() =
        runTest {
            val core = FakeCoreAPI()
            core.onObserveInbox = {
                flow {
                    emit(Observed.Snapshot(listOf(aisyah)))
                    error("the core stopped")
                }
            }

            val state = ChatsViewModel(core).state.first { it.failed }

            assertEquals(listOf(aisyah), state.rows)
        }

    private fun makeRow(
        key: String,
        title: String,
    ) = InboxRow(key = key, title = title, kind = ChatKind.DIRECT, preview = InboxPreview.Empty)
}
