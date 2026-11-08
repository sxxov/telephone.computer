package computer.telephone.designsystem

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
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

// ReplyStrip stands above the composer while the person replies to a message (SU-3): the quote, the count of suggested
// replies when there are any, which reopens the reply sheet, and Close, which ends the reply. It is the only reply
// indicator, on the canvas's quiet fill as the message field is. suggestions is how many suggested replies the message
// has: 0 shows no count.
@Composable
fun ReplyStrip(
    quote: QuoteContent,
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
                .background(colors.surfaceConversationQuiet, RoundedCornerShape(Tokens.Size.hit / 2))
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
                QuoteContent("Aisyah Rahman", "Are we still on for lunch tomorrow?"),
                onOpen = {},
                onClose = {},
                suggestions = 3,
            )
        }
        Sample("Replying, with none") {
            ReplyStrip(QuoteContent("You", "I'll be there at 12:15"), onOpen = {}, onClose = {})
        }
    }
}
