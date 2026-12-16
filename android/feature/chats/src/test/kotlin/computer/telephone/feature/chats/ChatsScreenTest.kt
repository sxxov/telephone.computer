package computer.telephone.feature.chats

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasScrollToIndexAction
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performScrollToIndex
import androidx.test.core.app.ApplicationProvider
import computer.telephone.core.client.ChatKind
import computer.telephone.core.client.InboxPreview
import computer.telephone.core.client.InboxRow
import computer.telephone.design.system.TelephoneTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.time.Instant
import java.time.ZoneOffset

// Where the list stands when a chat moves to the top, as WhatsApp's does: it keeps its first visible position, not the
// rows in view, so a move from below the view to the top shifts every row in view down one, and a move
// while the list is at its top shows the chat there. And where a failure goes when there are rows: at the list's head,
// above them, never over them.
@RunWith(RobolectricTestRunner::class)
class ChatsScreenTest {
    @get:Rule
    val compose = createComposeRule()

    private var rows by mutableStateOf(List(CHATS) { makeRow(it) })
    private var failed by mutableStateOf(false)
    private val stopped = ApplicationProvider.getApplicationContext<Context>().getString(R.string.chats_stopped)

    @Test
    fun aMoveToTheTopWhileScrolledShiftsTheRowsInViewDownOne() {
        show()
        compose.onNode(hasScrollToIndexAction()).performScrollToIndex(SCROLLED)
        compose.waitForIdle()
        val firstInView = measureTop(makeTitle(SCROLLED))
        assertNull("the row above the view is out of it", measureTop(makeTitle(SCROLLED - 1)))

        moveToTop(CHATS - 1)

        val shifted = measureTop(makeTitle(SCROLLED - 1))
        assertEquals("the row that was above the view takes the first row's place", firstInView, shifted)
    }

    @Test
    fun aMoveToTheTopWhileAtTheTopShowsTheChatThere() {
        show()
        val top = measureTop(makeTitle(0))

        moveToTop(CHATS - 1)

        assertNotNull("the moved chat is in view", measureTop(makeTitle(CHATS - 1)))
        assertEquals("the moved chat takes the top", top, measureTop(makeTitle(CHATS - 1)))
    }

    @Test
    fun aFailureWithRowsHeadsTheListAboveThem() {
        failed = true
        show()

        val failure = compose.onNodeWithText(stopped).fetchSemanticsNode().boundsInRoot
        val first = checkNotNull(measureTop(makeTitle(0))) { "the first row is in view" }
        assertTrue("the failure ends above the first row", failure.bottom <= first)
    }

    @Test
    fun aFailureWhileAtTheTopShowsAboveTheRows() {
        show()

        failed = true
        compose.waitForIdle()

        compose.onNodeWithText(stopped).assertIsDisplayed()
        val failure = compose.onNodeWithText(stopped).fetchSemanticsNode().boundsInRoot
        val first = checkNotNull(measureTop(makeTitle(0))) { "the first row is in view" }
        assertTrue("the failure ends above the first row", failure.bottom <= first)
    }

    private fun show() {
        compose.setContent {
            TelephoneTheme {
                ChatsScreen(
                    ChatsState(rows = rows, failed = failed),
                    Instant.EPOCH.atZone(ZoneOffset.UTC),
                    onOpen = {},
                    onLink = {},
                )
            }
        }
        compose.waitForIdle()
    }

    // moveToTop moves the chat at index to the top, as the core's next update would, and waits for the list to settle.
    private fun moveToTop(index: Int) {
        rows = listOf(rows[index]) + rows.filterIndexed { at, _ -> at != index }
        compose.waitForIdle()
    }

    private fun measureTop(text: String) =
        compose
            .onAllNodesWithText(text)
            .fetchSemanticsNodes()
            .firstOrNull()
            ?.boundsInRoot
            ?.top

    private fun makeRow(index: Int) =
        InboxRow(
            key = "chat$index",
            title = makeTitle(index),
            kind = ChatKind.DIRECT,
            preview = InboxPreview.Empty,
            lastActivityAt = Instant.EPOCH,
        )

    private fun makeTitle(index: Int) = "Chat %02d".format(index)

    private companion object {
        const val CHATS = 40
        const val SCROLLED = 10
    }
}
