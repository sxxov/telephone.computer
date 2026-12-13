package computer.telephone.feature.conversation

import androidx.compose.foundation.text.input.rememberTextFieldState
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
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.Density
import computer.telephone.core.client.ChatCapabilities
import computer.telephone.core.client.ChatHistory
import computer.telephone.core.client.ChatKind
import computer.telephone.core.client.ChatRow
import computer.telephone.core.client.HistorySync
import computer.telephone.core.client.SendRefusal
import computer.telephone.design.system.LARGEST_FONT_SCALE
import computer.telephone.design.system.TelephoneTheme
import computer.telephone.design.system.makeSampleRow
import org.junit.Assert.assertEquals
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
                        ConversationState(
                            chat = bookClub,
                            rows = listOf(makeSampleRow(long).copy(key = "long"), makeSampleRow("now", fromMe = true)),
                        ),
                        rememberTextFieldState(),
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

    @Test
    fun aSendThatWroteNothingSaysWhyUntilItIsDismissed() {
        var dismissed = 0
        compose.setContent {
            TelephoneTheme {
                ConversationScreen(
                    ConversationState(chat = bookClub, rows = emptyList()),
                    rememberTextFieldState("Count me in"),
                    sheetOpen = false,
                    onSend = {},
                )
                UnsentAlert(Unsent.Refused(SendRefusal.TOO_LONG), onDismiss = { dismissed++ })
            }
        }
        compose.onNodeWithText("Message not sent").assertIsDisplayed()
        compose.onNodeWithText("This message is too long for this chat.").assertIsDisplayed()
        compose.onNodeWithText("Count me in").assertExists()

        compose.onNodeWithText("OK").performClick()

        assertEquals(1, dismissed)
    }

    @Test
    fun aChatWhoseStreamsFailedSaysItStoppedUpdating() {
        compose.setContent {
            TelephoneTheme {
                ConversationScreen(
                    ConversationState(chat = bookClub, rows = emptyList(), failed = true),
                    rememberTextFieldState(),
                    sheetOpen = false,
                    onSend = {},
                )
            }
        }
        compose.onNodeWithText("This chat stopped updating").assertIsDisplayed()
    }

    private val bookClub =
        ChatRow(
            title = "Book club",
            kind = ChatKind.GROUP,
            capabilities = ChatCapabilities(),
            history = ChatHistory(sync = HistorySync.DEFAULT),
        )

    private val long = List(40) { "The plan for Saturday, sentence $it of many." }.joinToString(" ")
}
