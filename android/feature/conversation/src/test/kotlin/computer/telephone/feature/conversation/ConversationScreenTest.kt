package computer.telephone.feature.conversation

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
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
import computer.telephone.design.system.ReplyActions
import computer.telephone.design.system.ReplyChoices
import computer.telephone.design.system.ReplySheet
import computer.telephone.design.system.TelephoneTheme
import computer.telephone.design.system.makeSampleRow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.GraphicsMode

// The conversation's foot and what it says: the composer whole on screen under whatever reply it is given, the source's
// read-only line in its place, leaving the timeline where the composer does, Attach only with a picker, why a send
// wrote nothing, and a failure that never shares pixels with a row. Text is measured by the platform's own fonts, as
// the previews draw it, so a height measured here is the one a phone shows.
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ConversationScreenTest {
    @get:Rule
    val compose = createComposeRule()

    @Test
    fun theComposerStaysInViewWhenTheSheetAnswersALongMessageAtTheLargestText() {
        compose.setContent {
            val density = LocalDensity.current
            CompositionLocalProvider(LocalDensity provides Density(density.density, fontScale = LARGEST_FONT_SCALE)) {
                TelephoneTheme {
                    val message = makeSampleRow(long).copy(key = "long")
                    ConversationScreen(
                        ConversationState(chat = bookClub, rows = listOf(message, makeSampleRow("now", fromMe = true))),
                        rememberTextFieldState(),
                        ConversationActions(),
                    ) {
                        ReplySheet(
                            message,
                            "18:06",
                            ReplyChoices(null, rememberTextFieldState()),
                            ReplyActions(onInsert = {}),
                            Modifier.fillMaxWidth(),
                        )
                    }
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
                    ConversationActions(),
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
                    ConversationActions(),
                )
            }
        }
        compose.onNodeWithText("This chat stopped updating").assertIsDisplayed()
    }

    @Test
    fun aFailureWithRowsEndsTheTimelineAboveItAtEveryTextSize() {
        var fontScale by mutableStateOf(1f)
        compose.setContent {
            val density = LocalDensity.current
            CompositionLocalProvider(LocalDensity provides Density(density.density, fontScale = fontScale)) {
                TelephoneTheme {
                    ConversationScreen(
                        ConversationState(chat = bookClub, rows = screenful, failed = true),
                        rememberTextFieldState(),
                        ConversationActions(),
                    )
                }
            }
        }
        for (scale in listOf(1f, LARGEST_FONT_SCALE)) {
            fontScale = scale
            compose.waitForIdle()
            val failure = compose.onNodeWithText("This chat stopped updating").assertIsDisplayed().getBoundsInRoot()
            val timeline = compose.onNodeWithTag(TIMELINE).getBoundsInRoot()
            val newest = compose.onNodeWithText(screenful.last().text).assertIsDisplayed().getBoundsInRoot()
            val composer = compose.onNodeWithTag(COMPOSER).getBoundsInRoot()
            assertTrue("at $scale, the rows end above the failure", timeline.bottom <= failure.top)
            assertTrue("at $scale, the newest row is whole above it", newest.bottom <= timeline.bottom)
            assertTrue("at $scale, the composer stays under it", failure.bottom <= composer.top)
        }
    }

    @Test
    fun theReadOnlyLineLeavesTheTimelineWhereTheComposerDoes() {
        var send by mutableStateOf(true)
        compose.setContent {
            TelephoneTheme {
                ConversationScreen(
                    ConversationState(chat = bookClub.copy(capabilities = ChatCapabilities(send = send)), screenful),
                    rememberTextFieldState(),
                    ConversationActions(),
                )
            }
        }
        val withComposer = compose.onNodeWithTag(TIMELINE).getBoundsInRoot().bottom

        send = false
        compose.waitForIdle()

        compose.onNodeWithText("You can't send messages to this chat.").assertIsDisplayed()
        assertEquals(withComposer, compose.onNodeWithTag(TIMELINE).getBoundsInRoot().bottom)
    }

    @Test
    fun aChatTheSourceTakesNoMessageInShowsTheReadOnlyLineInsteadOfTheComposer() {
        compose.setContent {
            TelephoneTheme {
                ConversationScreen(
                    ConversationState(chat = bookClub.copy(capabilities = ChatCapabilities()), rows = emptyList()),
                    rememberTextFieldState(),
                    ConversationActions(),
                )
            }
        }
        compose.onNodeWithText("You can't send messages to this chat.").assertIsDisplayed()
        compose.onNodeWithTag(COMPOSER).assertDoesNotExist()
    }

    @Test
    fun aChatThatTakesFilesShowsNoAttachUntilThereIsAPicker() {
        compose.setContent {
            TelephoneTheme {
                ConversationScreen(
                    ConversationState(chat = bookClub, rows = emptyList()),
                    rememberTextFieldState(),
                    ConversationActions(),
                )
            }
        }
        compose.onNodeWithTag(COMPOSER).assertIsDisplayed()
        compose.onNodeWithContentDescription("Attach").assertDoesNotExist()
    }

    // A group the account may post in and send files to.
    private val bookClub =
        ChatRow(
            title = "Book club",
            kind = ChatKind.GROUP,
            capabilities = ChatCapabilities(send = true, attach = true),
            history = ChatHistory(sync = HistorySync.DEFAULT),
        )

    // More rows than the screen holds at any text size, the newest last.
    private val screenful = List(40) { makeSampleRow("Message $it", fromMe = it % 3 == 0).copy(key = "m$it") }

    private val long = List(40) { "The plan for Saturday, sentence $it of many." }.joinToString(" ")
}
