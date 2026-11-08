package computer.telephone.feature.conversation

import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performScrollToIndex
import computer.telephone.coreclient.MemoryMark
import computer.telephone.coreclient.MessageStatus
import computer.telephone.coreclient.TimelineRow
import computer.telephone.designsystem.TelephoneTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.time.Instant
import kotlin.math.abs

// The timeline's motion, frame by frame on the test clock: no row in view moves more than half its height in one
// frame, which a jump does and an animation never does, and the rows end where the list's rules put them.
@RunWith(RobolectricTestRunner::class)
class TimelineTest {
    @get:Rule
    val compose = createComposeRule()

    private var rows by mutableStateOf(List(30) { row("m$it") })

    @Test
    fun aRowArrivingAtTheNewestRisesIntoView() {
        show()
        val frames = watch(listOf("m29", "m28", "m27")) { rows = rows + row("new") }
        frames.assertNoJump()
        frames.assertMovedOver("m29")
        assertTrue("the new row ends in view", top("new") != null)
        assertTrue("the new row ends below the last", top("new")!! > top("m29")!!)
    }

    @Test
    fun aRowArrivingDuringARiseIsFollowedToo() {
        show()
        val frames =
            watch(listOf("m29", "m28")) {
                rows = rows + row("first")
                repeat(3) { compose.mainClock.advanceTimeByFrame() }
                rows = rows + row("second")
            }
        frames.assertNoJump()
        assertTrue("the second row ends in view, below the first", top("second")!! > top("first")!!)
    }

    @Test
    fun aSendRisesIntoView() {
        show()
        val send = row("send", mine = true, status = MessageStatus.PENDING)
        val frames = watch(listOf("m29", "m28")) { rows = rows + send }
        frames.assertNoJump()
        frames.assertMovedOver("m29")
        assertTrue("the send ends in view", top("send") != null)
    }

    @Test
    fun olderRowsLoadedAboveLeaveTheViewStill() {
        show()
        val frames = watch(listOf("m29", "m28", "m27", "m26")) { rows = List(20) { row("old$it") } + rows }
        frames.assertStill()
    }

    @Test
    fun aRowArrivingWhileReadingBackLeavesTheViewStill() {
        show()
        compose.onNodeWithTag(LIST).performScrollToIndex(15)
        compose.waitForIdle()
        val inView = listOf("m14", "m13", "m12")
        val frames = watch(inView) { rows = rows + row("new") }
        frames.assertStill()
        assertEquals("the new row stays out of view", null, top("new"))
    }

    @Test
    fun aStatusChangeLeavesEveryRowStill() {
        rows = rows + row("send", mine = true, status = MessageStatus.PENDING)
        show()
        val frames =
            watch(listOf("send", "m29", "m28")) {
                rows = rows.dropLast(1) + row("send", mine = true, status = MessageStatus.READ)
            }
        frames.assertStill()
    }

    @Test
    fun aRowInsertedInViewMovesTheRowsBeforeItSmoothly() {
        show()
        val frames =
            watch(listOf("m29", "m28", "m27", "m26")) {
                rows = rows.take(28) + row("late") + rows.drop(28)
            }
        frames.assertNoJump()
        frames.assertMovedOver("m27")
        assertTrue("the rows after the new one stay", frames.first()["m29"] == frames.last()["m29"])
    }

    @Test
    fun anEditThatGrowsARowMovesTheRowsBeforeItSmoothly() {
        show()
        val edited = rows[28].copy(text = List(6) { "line $it" }.joinToString("\n"))
        val frames =
            watch(listOf("m29", "m27", "m26")) {
                rows = rows.take(28) + edited + rows.drop(29)
            }
        frames.assertNoJump()
        frames.assertMovedOver("m27")
        assertTrue("the rows after the edited one stay", frames.first()["m29"] == frames.last()["m29"])
    }

    @Test
    fun aRowDeletedInViewMovesTheRowsBeforeItSmoothly() {
        show()
        val frames =
            watch(listOf("m29", "m27", "m26")) {
                rows = rows.take(28) + rows.drop(29)
            }
        frames.assertNoJump()
        frames.assertMovedOver("m27")
        assertTrue("the rows after the deleted one stay", frames.first()["m29"] == frames.last()["m29"])
    }

    private fun show() {
        compose.setContent { TelephoneTheme { Timeline(rows, Modifier.fillMaxSize().testTag(LIST)) } }
        compose.waitForIdle()
        compose.mainClock.autoAdvance = false
    }

    // watch makes the change, then reads where each named row's text is in every frame until the list has settled.
    private fun watch(
        texts: List<String>,
        change: () -> Unit,
    ): List<Map<String, Float>> {
        val first = tops(texts)
        compose.runOnUiThread(change)
        return listOf(first) + List(FRAMES) { compose.mainClock.advanceTimeByFrame().let { tops(texts) } }
    }

    private fun tops(texts: List<String>) = texts.mapNotNull { text -> top(text)?.let { text to it } }.toMap()

    private fun top(text: String) =
        compose
            .onAllNodesWithText(text)
            .fetchSemanticsNodes()
            .firstOrNull()
            ?.boundsInRoot
            ?.top

    private fun height(text: String) =
        compose
            .onAllNodesWithText(text)
            .fetchSemanticsNodes()
            .first()
            .boundsInRoot.height

    // A jump: a row in view moves more than half its own height between two frames.
    private fun List<Map<String, Float>>.assertNoJump() {
        zipWithNext().forEachIndexed { frame, (before, after) ->
            for ((text, top) in after) {
                val was = before[text] ?: continue
                val limit = height(text) / 2
                assertTrue("$text moved ${top - was} px in frame $frame", abs(top - was) <= limit)
            }
        }
    }

    private fun List<Map<String, Float>>.assertStill() {
        for ((frame, tops) in withIndex()) assertEquals("frame $frame", first(), tops)
    }

    // The row moved, over more than one frame: it was animated, not left in place.
    private fun List<Map<String, Float>>.assertMovedOver(text: String) {
        val steps = zipWithNext().count { (before, after) -> before[text] != after[text] }
        assertTrue("$text moved in $steps frames", steps > 1)
    }

    private companion object {
        const val LIST = "list"
        const val FRAMES = 120

        fun row(
            key: String,
            mine: Boolean = false,
            status: MessageStatus = MessageStatus.READ,
        ) = TimelineRow(
            key = key,
            fromMe = mine,
            text = key,
            sentAt = Instant.EPOCH,
            status = status,
            quote = TimelineRow.Quote.Empty,
            memory = MemoryMark.NONE,
        )
    }
}
