package computer.telephone.feature.conversation

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.unit.Density
import computer.telephone.coreclient.ChatCapabilities
import computer.telephone.coreclient.ChatHistory
import computer.telephone.coreclient.ChatKind
import computer.telephone.coreclient.ChatRow
import computer.telephone.coreclient.HistorySync
import computer.telephone.designsystem.LARGEST_FONT_SCALE
import computer.telephone.designsystem.TelephoneTheme
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

// The reply sheet keeps to the room between the conversation bar and the composer: whatever message it answers, at the
// largest text, the composer is whole on screen, and the timeline keeps its newest one-line bubble whole.
@RunWith(RobolectricTestRunner::class)
class ConversationScreenTest {
    @get:Rule
    val compose = createComposeRule()

    @Test
    fun theComposerStaysInViewWhenTheSheetAnswersALongMessageAtTheLargestText() {
        compose.setContent {
            val density = LocalDensity.current
            CompositionLocalProvider(LocalDensity provides Density(density.density, fontScale = LARGEST_FONT_SCALE)) {
                TelephoneTheme {
                    ConversationScreen(
                        chat =
                            ChatRow(
                                title = "Book club",
                                kind = ChatKind.GROUP,
                                capabilities = ChatCapabilities(),
                                history = ChatHistory(sync = HistorySync.DEFAULT),
                            ),
                        rows = listOf(row("long", text = long), row("now", mine = true)),
                        sheetOpen = true,
                        onSend = {},
                    )
                }
            }
        }
        val composer = compose.onNodeWithTag(COMPOSER).assertIsDisplayed().getBoundsInRoot()
        val screen = compose.onRoot().getBoundsInRoot()
        assertTrue("the composer is drawn", composer.bottom > composer.top)
        assertTrue("the composer is whole on screen", composer.top >= screen.top && composer.bottom <= screen.bottom)
        // The timeline keeps the newest bubble, one line long, whole above the sheet.
        val timeline = compose.onNodeWithTag(TIMELINE).getBoundsInRoot()
        val newest = compose.onNodeWithText("now").getBoundsInRoot()
        assertTrue("the newest bubble is whole", newest.top >= timeline.top && newest.bottom <= timeline.bottom)
        // TalkBack reads the sheet's message whole, though the sheet shows four lines of it.
        compose.onNode(hasText(long, substring = true) and hasClickAction()).assertExists()
    }

    private val long = List(40) { "The plan for Saturday, sentence $it of many." }.joinToString(" ")
}
