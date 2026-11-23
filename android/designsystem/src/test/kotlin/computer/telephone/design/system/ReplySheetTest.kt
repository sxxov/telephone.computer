package computer.telephone.design.system

import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeDown
import androidx.compose.ui.test.swipeUp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import computer.telephone.core.client.ReplyOption
import computer.telephone.core.client.ReplyTarget
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

// The message the reply sheet answers: cut to its lines on screen, read whole, and a tap on it shrinks the sheet.
@RunWith(RobolectricTestRunner::class)
class ReplySheetTest {
    @get:Rule
    val compose = createComposeRule()

    @Test
    fun aTapOnTheMessageShrinksTheSheet() {
        var collapsed = 0
        compose.setContent {
            TelephoneTheme {
                ReplySheet(
                    ReplyTarget(makeSampleRow(long)),
                    "18:06",
                    choices = ReplyChoices(null, rememberTextFieldState()),
                    actions = ReplyActions(onInsert = {}, onCollapse = { collapsed++ }),
                )
            }
        }
        // The message's node holds its words whole, which is what TalkBack reads.
        compose.onNodeWithText(long, substring = true).performClick()
        assertEquals(1, collapsed)
    }

    // SU-3: a drag down shrinks the sheet to its small size first, then the same drag scrolls its options back.
    @Test
    fun aDragDownShrinksTheSheetThenScrollsItsOptions() {
        compose.setContent {
            TelephoneTheme {
                ReplySheet(
                    ReplyTarget(makeSampleRow("Are we still on for lunch tomorrow?")),
                    "09:38",
                    choices =
                        ReplyChoices(List(8) { ReplyOption("Option $it", memoryCount = 2) }, rememberTextFieldState()),
                    actions = ReplyActions(onInsert = {}),
                    modifier = Modifier.heightIn(max = 480.dp).testTag(SHEET),
                )
            }
        }
        val first = compose.onNodeWithText("Option 0")
        val firstTop = first.getUnclippedBoundsInRoot().top
        val tall = compose.onNodeWithTag(SHEET).getUnclippedBoundsInRoot().height
        // A drag up on the expanded sheet scrolls its options forward, past their first row.
        compose.onNodeWithText("Option 3").performTouchInput { swipeUp(startY = bottom, endY = top) }
        compose.waitForIdle()
        assertTrue(first.getUnclippedBoundsInRoot().top < firstTop)

        compose.onNodeWithText("Option 3").performTouchInput { swipeDown(startY = top, endY = top + 4000f) }
        compose.waitForIdle()
        val small = compose.onNodeWithTag(SHEET).getUnclippedBoundsInRoot().height
        assertTrue("shrunk: $small < $tall", small < tall)
        // Its options scrolled back by the rest of the drag: the first option at the top again.
        assertEquals(firstTop, first.getUnclippedBoundsInRoot().top)
    }

    // SU-3: a drag that only shrinks the sheet leaves it a sheet; one that goes on past its small size, the collapse
    // distance in all, turns it into the reply strip, on the options and on the message alike.
    @Test
    fun aDragPastTheSmallSizeCollapsesTheSheet() {
        var collapsed = 0
        compose.setContent {
            TelephoneTheme {
                ReplySheet(
                    ReplyTarget(makeSampleRow("Are we still on for lunch tomorrow?")),
                    "09:38",
                    choices =
                        ReplyChoices(List(8) { ReplyOption("Option $it", memoryCount = 2) }, rememberTextFieldState()),
                    actions = ReplyActions(onInsert = {}, onCollapse = { collapsed++ }),
                    modifier = Modifier.heightIn(max = 480.dp).testTag(SHEET),
                )
            }
        }
        val tall = compose.onNodeWithTag(SHEET).getUnclippedBoundsInRoot().height
        compose.onNodeWithText("Option 3").performTouchInput { swipeDown(startY = top, endY = top + 60f) }
        compose.waitForIdle()
        assertTrue(compose.onNodeWithTag(SHEET).getUnclippedBoundsInRoot().height < tall)
        assertEquals(0, collapsed)

        compose.onNodeWithText("Option 0").performTouchInput { swipeDown(startY = top, endY = top + 4000f) }
        compose.waitForIdle()
        assertEquals(1, collapsed)

        compose.onNodeWithText("Are we still on for lunch tomorrow?").performTouchInput {
            swipeDown(startY = top, endY = top + 4000f)
        }
        compose.waitForIdle()
        assertEquals(2, collapsed)
    }

    // SU-3: at its small size the sheet shows its first option whole, ending above the fade at the options' foot, so
    // only the second option's top is under it.
    @Test
    fun theSmallSizeEndsItsFirstOptionAboveTheFade() {
        compose.setContent {
            TelephoneTheme {
                CompositionLocalProvider(LocalSheetShrunk provides true) {
                    ReplySheet(
                        ReplyTarget(makeSampleRow("Are we still on for lunch tomorrow?")),
                        "09:38",
                        choices =
                            ReplyChoices(
                                List(3) { ReplyOption("Option $it", memoryCount = it + 1) },
                                rememberTextFieldState(),
                            ),
                        actions = ReplyActions(onInsert = {}),
                    )
                }
            }
        }
        // The first option's source line, its last: each option cites its own count of memories.
        val firstFoot = compose.onNodeWithText("From 1 memory").getUnclippedBoundsInRoot().bottom
        val askTop = compose.onNode(hasSetTextAction()).getUnclippedBoundsInRoot().top
        assertTrue("$askTop - $firstFoot >= fade", askTop - firstFoot >= Tokens.Layout.sheetOptionsFade)
    }

    private val long = List(40) { "The plan for Saturday, sentence $it of many." }.joinToString(" ")
}

private const val SHEET = "sheet"
