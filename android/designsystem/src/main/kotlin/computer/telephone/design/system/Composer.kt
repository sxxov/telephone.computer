package computer.telephone.design.system

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButtonColors
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource

// Composer is the bottom of a conversation (CH-8): Attach, the message field and Send. Attach is drawn only when it has
// an action: a chat whose source takes no files, or a screen with no picker yet, shows the field and Send alone. The
// field is the canvas's quiet fill and grows line by line as the words do, up to Count.composerLines, keeping the
// corner it has at one line. Send is off while the field is empty, on the canvas's disabled fill so it stands no
// lighter than Attach, and sending is always a tap on it; the composer has no refine button (SU-3). A swipe to reply
// raises the field's focus through focus (C151).
// The room a conversation leaves under the composer, above the navigation bar or the keyboard. A line drawn in the
// composer's place keeps it too, so the timeline's bottom edge does not move between them.
val composerBottomInset = Tokens.Space.x1

@Composable
fun Composer(
    state: TextFieldState,
    onAttach: (() -> Unit)?,
    onSend: () -> Unit,
    modifier: Modifier = Modifier,
    focus: FocusRequester? = null,
) {
    val colors = TelephoneTheme.colors
    Row(
        modifier = modifier.padding(horizontal = Tokens.Space.x3),
        horizontalArrangement = Arrangement.spacedBy(Tokens.Space.x2),
        verticalAlignment = Alignment.Bottom,
    ) {
        if (onAttach != null) {
            ComposerButton(
                Symbols.add,
                stringResource(R.string.ds_attach),
                onAttach,
                IconButtonDefaults.filledIconButtonColors(
                    containerColor = colors.surfaceConversationQuiet,
                    contentColor = colors.textPrimary,
                ),
            )
        }
        TextField(
            state = state,
            modifier =
                Modifier
                    .weight(1f)
                    .heightIn(min = Tokens.Size.hit)
                    .then(focus?.let { Modifier.focusRequester(it) } ?: Modifier),
            textStyle = Tokens.Typography.body,
            placeholder = { Text(stringResource(R.string.ds_message), style = Tokens.Typography.body) },
            lineLimits = TextFieldLineLimits.MultiLine(maxHeightInLines = Tokens.Count.composerLines),
            shape = fieldShape,
            colors = quietFieldColors(colors.surfaceConversationQuiet),
            contentPadding =
                TextFieldDefaults.contentPaddingWithoutLabel(
                    start = Tokens.Space.x4,
                    top = Tokens.Space.x3,
                    end = Tokens.Space.x4,
                    bottom = Tokens.Space.x3,
                ),
        )
        ComposerButton(
            Symbols.arrowUpward,
            stringResource(R.string.ds_send),
            onSend,
            IconButtonDefaults.filledIconButtonColors(
                containerColor = colors.accentFill,
                contentColor = colors.textOnAccent,
                disabledContainerColor = colors.stateDisabledOnCanvas,
                disabledContentColor = colors.textDisabled,
            ),
            enabled = state.text.isNotBlank(),
        )
    }
}

// Attach or Send: a filled icon button of the touch target's size, its symbol at the standalone icon's.
@Composable
private fun ComposerButton(
    symbol: ImageVector,
    label: String,
    onClick: () -> Unit,
    colors: IconButtonColors,
    enabled: Boolean = true,
) {
    FilledIconButton(onClick = onClick, enabled = enabled, modifier = Modifier.size(Tokens.Size.hit), colors = colors) {
        Icon(symbol, contentDescription = label, modifier = Modifier.size(standaloneIcon()))
    }
}

// A quiet field's shape, the message field's and the reply strip's: a capsule's corner at one line, half the touch
// target, kept as the field grows.
internal val fieldShape = RoundedCornerShape(Tokens.Size.hit / 2)

// A field on a quiet fill: no indicator line, the accent's cursor, and the secondary placeholder.
@Composable
internal fun quietFieldColors(fill: Color) =
    TelephoneTheme.colors.let { colors ->
        TextFieldDefaults.colors(
            focusedContainerColor = fill,
            unfocusedContainerColor = fill,
            disabledContainerColor = fill,
            focusedIndicatorColor = Color.Transparent,
            unfocusedIndicatorColor = Color.Transparent,
            disabledIndicatorColor = Color.Transparent,
            focusedTextColor = colors.textPrimary,
            unfocusedTextColor = colors.textPrimary,
            cursorColor = colors.accentFill,
            focusedPlaceholderColor = colors.textSecondary,
            unfocusedPlaceholderColor = colors.textSecondary,
            focusedLeadingIconColor = colors.textSecondary,
            unfocusedLeadingIconColor = colors.textSecondary,
        )
    }

@BoardPreviews
@Composable
private fun ComposerPreview() {
    Board(Page.Conversation) {
        Sample("Empty: Send is off") {
            Composer(rememberTextFieldState(), onAttach = {}, onSend = {})
        }
        Sample("A word: Send is on") {
            Composer(rememberTextFieldState("On my way"), onAttach = {}, onSend = {})
        }
        Sample("Grown to three lines") {
            Composer(
                rememberTextFieldState(
                    "I'll pick up the cake on the way, and the candles if the shop still has them. " +
                        "Anything else we need?",
                ),
                onAttach = {},
                onSend = {},
            )
        }
        Sample("No Attach: the field and Send alone") {
            Composer(rememberTextFieldState("On my way"), onAttach = null, onSend = {})
        }
    }
}
