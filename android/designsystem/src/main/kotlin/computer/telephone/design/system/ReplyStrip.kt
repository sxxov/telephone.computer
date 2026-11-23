package computer.telephone.design.system

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import computer.telephone.core.client.MediaKind
import computer.telephone.core.client.MessageSummary

// ReplyStrip stands above the composer while the person replies to a message (SU-3): the quote, the count of suggested
// replies when there are any, which reopens the reply sheet, and Close, which ends the reply. It is the only reply
// indicator, on the canvas's quiet fill and in the shape of the message field. quote is the message replied to, in the
// line the core composes for its row (TimelineRow.summary), and suggestions how many suggested replies it has: 0 shows
// no count.
@Composable
fun ReplyStrip(
    quote: MessageSummary,
    onOpen: () -> Unit,
    onClose: () -> Unit,
    modifier: Modifier = Modifier,
    suggestions: Int = 0,
) {
    val colors = TelephoneTheme.colors
    Row(
        modifier =
            modifier
                .padding(horizontal = Tokens.Space.x3)
                .background(colors.surfaceConversationQuiet, fieldShape)
                .padding(start = Tokens.Space.x2, top = Tokens.Space.x1, bottom = Tokens.Space.x1),
        horizontalArrangement = Arrangement.spacedBy(Tokens.Space.x1),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Quote(quote, on = QuoteSurface.Strip, modifier = Modifier.weight(1f))
        if (suggestions > 0) {
            val label = pluralStringResource(R.plurals.ds_suggested_replies, suggestions, formatCount(suggestions))
            val em =
                with(LocalDensity.current) {
                    Tokens.Typography.smallButton.fontSize
                        .toDp()
                }
            TextButton(
                onClick = onOpen,
                modifier =
                    Modifier.clearAndSetSemantics {
                        contentDescription = label
                        role = Role.Button
                    },
            ) {
                Icon(
                    Symbols.autoAwesome,
                    contentDescription = null,
                    tint = colors.textPrimary,
                    modifier = Modifier.size(em),
                )
                Text(
                    formatCount(suggestions),
                    style = Tokens.Typography.smallButton,
                    color = colors.textPrimary,
                    modifier = Modifier.padding(start = Tokens.Space.x1),
                )
            }
        }
        IconButton(onClick = onClose) {
            Icon(
                Symbols.close,
                contentDescription = stringResource(R.string.ds_cancel_reply),
                tint = colors.textSecondary,
                modifier = Modifier.size(standaloneIcon()),
            )
        }
    }
}

@BoardPreviews
@Composable
private fun ReplyStripPreview() {
    Board(Page.Conversation) {
        Sample("Replying, with three suggestions") {
            ReplyStrip(
                makeSampleSummary("Are we still on for lunch tomorrow?", senderName = "Aisyah Rahman"),
                onOpen = {},
                onClose = {},
                suggestions = 3,
            )
        }
        Sample("Replying, with none") {
            ReplyStrip(
                makeSampleSummary("I'll be there at 12:15", fromMe = true),
                onOpen = {},
                onClose = {},
            )
        }
        Sample("Replying to a photo with no caption, as tall as replying to words") {
            ReplyStrip(
                makeSampleSummary("", senderName = "Aisyah Rahman", kind = MediaKind.PHOTO),
                onOpen = {},
                onClose = {},
            )
        }
        Sample("Replying to the person's own voice note") {
            ReplyStrip(
                makeSampleSummary("", fromMe = true, kind = MediaKind.VOICE, durationMs = 7_000),
                onOpen = {},
                onClose = {},
                suggestions = 2,
            )
        }
    }
}
