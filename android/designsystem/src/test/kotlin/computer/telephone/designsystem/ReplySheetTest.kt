package computer.telephone.designsystem

import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import org.junit.Assert.assertEquals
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
                    ReplyTarget(sampleRow(long), "18:06"),
                    options = null,
                    ask = rememberTextFieldState(),
                    actions = ReplyActions(onInsert = {}, onCollapse = { collapsed++ }),
                )
            }
        }
        // The message's node holds its words whole, which is what TalkBack reads.
        compose.onNodeWithText(long, substring = true).performClick()
        assertEquals(1, collapsed)
    }

    private val long = List(40) { "The plan for Saturday, sentence $it of many." }.joinToString(" ")
}
