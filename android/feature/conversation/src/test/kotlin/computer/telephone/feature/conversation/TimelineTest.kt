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
import computer.telephone.core.client.MessageStatus
import computer.telephone.design.system.TelephoneTheme
import computer.telephone.design.system.makeSampleRow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import kotlin.math.abs

// The timeline's motion, frame by frame on the test clock: no row in view moves more than half its height in one
// frame, which a jump does and an animation never does, and the rows end where the list's rules put them.
@RunWith(RobolectricTestRunner::class)
class TimelineTest {
    @get:Rule
    val compose = createComposeRule()

    private var rows by mutableStateOf(List(30) { makeSampleRow("m$it") })

    @Test
    fun aRowArrivingAtTheNewestRisesIntoView() {
        show()
        val frames = watch(listOf("m29", "m28", "m27")) { rows = rows + makeSampleRow("new") }
        frames.assertNoJump()
        frames.assertMovedOver("m29")
        assertTrue("the new row ends in view", measureTop("new") != null)
        assertTrue("the new row ends below the last", measureTop("new")!! > measureTop("m29")!!)
    }

    @Test
    fun aRowArrivingDuringARiseIsFollowedToo() {
        show()
        val frames =
            watch(listOf("m29", "m28")) {
                rows = rows + makeSampleRow("first")
                repeat(3) { compose.mainClock.advanceTimeByFrame() }
                rows = rows + makeSampleRow("second")
            }
        frames.assertNoJump()
        assertTrue("the second row ends in view, below the first", measureTop("second")!! > measureTop("first")!!)
    }

    // The rise takes the second row on at the speed it has, as iOS's glide adds a glide to a running one: it neither
    // stops for a frame nor starts again from rest.
    @Test
    fun aRowArrivingDuringARiseKeepsItsSpeed() {
        show()
        compose.runOnUiThread { rows = rows + makeSampleRow("first") }
        val before = List(RISE) { compose.mainClock.advanceTimeByFrame().let { measureTop("m29")!! } }
        compose.runOnUiThread { rows = rows + makeSampleRow("second") }
        val after = List(SPAN) { compose.mainClock.advanceTimeByFrame().let { measureTop("m29")!! } }
        val speed = before[RISE - 2] - before[RISE - 1]
        val steps = (listOf(before.last()) + after).zipWithNext { was, now -> was - now }
        assertTrue("the rise had begun", speed > 0)
        assertTrue("the rise moved $speed px a frame, then $steps once the second row came", steps.all { it >= speed })
    }

    @Test
    fun aSendRisesIntoView() {
        show()
        val send = makeSampleRow("send", fromMe = true, status = MessageStatus.PENDING)
        val frames = watch(listOf("m29", "m28")) { rows = rows + send }
        frames.assertNoJump()
        frames.assertMovedOver("m29")
        assertTrue("the send ends in view", measureTop("send") != null)
    }

    // A chat too short to fill the view starts at the top, under the bar, as WhatsApp's does (C150).
    @Test
    fun aShortChatStartsAtTheTop() {
        rows = List(SHORT) { makeSampleRow("m$it") }
        show()
        val list = compose.onNodeWithTag(LIST).fetchSemanticsNode().boundsInRoot
        val above = measureTop("m0")!! - list.top
        val below = list.bottom - (measureTop("m${SHORT - 1}")!! + measureHeight("m${SHORT - 1}"))
        assertTrue("the rows begin $above px from the top and end $below px from the bottom", above < below)
    }

    // A send in a short chat takes the room below the newest row, so nothing in view moves (CH-12).
    @Test
    fun aSendInAShortChatMovesNothingInView() {
        rows = List(SHORT) { makeSampleRow("m$it") }
        show()
        val inView = List(SHORT) { "m$it" }
        val frames =
            watch(inView) { rows = rows + makeSampleRow("send", fromMe = true, status = MessageStatus.PENDING) }
        frames.assertStill()
        assertTrue("the send ends below the newest row", measureTop("send")!! > measureTop("m${SHORT - 1}")!!)
    }

    @Test
    fun olderRowsLoadedAboveLeaveTheViewStill() {
        show()
        val frames = watch(listOf("m29", "m28", "m27", "m26")) { rows = List(20) { makeSampleRow("old$it") } + rows }
        frames.assertStill()
    }

    @Test
    fun aRowArrivingWhileReadingBackLeavesTheViewStill() {
        show()
        compose.onNodeWithTag(LIST).performScrollToIndex(15)
        compose.waitForIdle()
        val inView = listOf("m14", "m13", "m12")
        val frames = watch(inView) { rows = rows + makeSampleRow("new") }
        frames.assertStill()
        assertEquals("the new row stays out of view", null, measureTop("new"))
    }

    @Test
    fun aStatusChangeLeavesEveryRowStill() {
        rows = rows + makeSampleRow("send", fromMe = true, status = MessageStatus.PENDING)
        show()
        val frames =
            watch(listOf("send", "m29", "m28")) {
                rows = rows.dropLast(1) + makeSampleRow("send", fromMe = true, status = MessageStatus.READ)
            }
        frames.assertStill()
    }

    @Test
    fun aRowInsertedInViewMovesTheRowsBeforeItSmoothly() {
        show()
        val frames =
            watch(listOf("m29", "m28", "m27", "m26")) {
                rows = rows.take(28) + makeSampleRow("late") + rows.drop(28)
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
        val first = measureTops(texts)
        compose.runOnUiThread(change)
        return listOf(first) + List(FRAMES) { compose.mainClock.advanceTimeByFrame().let { measureTops(texts) } }
    }

    private fun measureTops(texts: List<String>) =
        texts.mapNotNull { text -> measureTop(text)?.let { text to it } }.toMap()

    private fun findBounds(text: String) =
        compose
            .onAllNodesWithText(text)
            .fetchSemanticsNodes()
            .firstOrNull()
            ?.boundsInRoot

    private fun measureTop(text: String) = findBounds(text)?.top

    private fun measureHeight(text: String) = checkNotNull(findBounds(text)) { "no row reads the text" }.height

    // A jump: a row in view moves more than half its own height between two frames.
    private fun List<Map<String, Float>>.assertNoJump() {
        zipWithNext().forEachIndexed { frame, (before, after) ->
            for ((text, top) in after) {
                val was = before[text] ?: continue
                val limit = measureHeight(text) / 2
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

        // The frames a rise runs before a second row arrives, and the frames after it that keep the rise's speed.
        const val RISE = 5
        const val SPAN = 2

        // A chat whose rows fill a third of the view at most.
        const val SHORT = 3
    }
}
