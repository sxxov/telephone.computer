package computer.telephone.feature.conversation

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import computer.telephone.core.client.MessageStatus
import computer.telephone.core.client.TimelineRow
import computer.telephone.design.system.ContentSwitch
import computer.telephone.design.system.ReplyActions
import computer.telephone.design.system.ReplyChoices
import computer.telephone.design.system.ReplySheet
import computer.telephone.design.system.ReplyStrip
import computer.telephone.design.system.ScreenPreviews
import computer.telephone.design.system.SwitchMotion
import computer.telephone.design.system.TelephoneTheme
import computer.telephone.design.system.makeSampleOption
import computer.telephone.design.system.rememberTimeFormat
import java.time.ZoneId

// Reply is the reply sheet on the message the state replies to, or the strip it has shrunk to: drawn from the state
// alone, each tap handed to commands.
@Composable
internal fun Reply(
    state: ConversationState,
    ask: TextFieldState,
    commands: ReplyCommands,
) {
    val time = rememberTimeFormat(LocalConfiguration.current.locales[0], ZoneId.systemDefault())
    val row = state.replyRow
    ContentSwitch(state.reply, motion = SwitchMotion.Rise) { reply ->
        if (reply != null && row != null) {
            when (reply.shown) {
                Reply.Shown.SHEET -> {
                    ReplySheet(
                        row,
                        time.format(row.sentAt),
                        ReplyChoices(state.replyOptions, ask),
                        ReplyActions(onInsert = commands.onInsert, onCollapse = commands.onShrink),
                        Modifier.fillMaxWidth(),
                    )
                }

                Reply.Shown.STRIP -> {
                    ReplyStrip(
                        row.summary,
                        onOpen = commands.onGrow,
                        onClose = commands.onEnd,
                        suggestions = state.replyCount,
                    )
                }
            }
        }
    }
}

// A message with suggestions in a chat: their group in its bubble's place, the first option with its Send.
@ScreenPreviews
@Composable
private fun ConversationScreenSuggestionsPreview() {
    TelephoneTheme {
        ConversationScreen(
            ConversationState(sampleChat, suggestionRows),
            rememberTextFieldState(),
            ConversationActions(),
        )
    }
}

// The reply sheet open on the message, over the composer.
@ScreenPreviews
@Composable
private fun ConversationScreenReplySheetPreview() {
    TelephoneTheme {
        ConversationScreen(
            ConversationState(sampleChat, suggestionRows, reply = Reply(QUESTION, Reply.Shown.SHEET)),
            rememberTextFieldState(),
            ConversationActions(),
        )
    }
}

// The sheet shrunk into the strip, with the options' count, and the first option's words in the composer.
@ScreenPreviews
@Composable
private fun ConversationScreenReplyStripPreview() {
    TelephoneTheme {
        ConversationScreen(
            ConversationState(sampleChat, suggestionRows, reply = Reply(QUESTION, Reply.Shown.STRIP)),
            rememberTextFieldState(lunchOptions[0].text),
            ConversationActions(),
        )
    }
}

// The key of the question the suggestion previews answer, and its options.
private const val QUESTION = "question"

private val lunchOptions =
    listOf(
        "Yes! 12:15 at the usual place?",
        "Can we push it to Friday instead?",
        "Yes, I'll book the place near the station",
    ).map(::makeSampleOption)

// A short morning in the group whose newest message, from someone else, has suggestions.
private val suggestionRows =
    listOf(
        makeSampleMessage("a", "Ana", "Morning! Is everyone around this week?", "2026-11-08T08:58:00Z")
            .copy(opensDay = true),
        makeSampleMessage("b", "", "Mostly, yes", "2026-11-08T09:02:00Z", MessageStatus.READ),
        makeSampleMessage(QUESTION, "Ben", "Are we still on for lunch tomorrow?", "2026-11-08T09:38:00Z")
            .copy(suggestions = TimelineRow.Suggestions.Ready(lunchOptions)),
    )
