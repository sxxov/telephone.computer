package computer.telephone.design.system

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.TextStyle
import java.text.NumberFormat

// UnreadBadge is a chat's or a Space's unread count: the number on the accent (C135), not the error red Material's
// Badge takes, or on the quiet grey for a muted chat, as WhatsApp greys a muted chat's count. It grows with the text
// from its least height.
@Composable
fun UnreadBadge(
    unread: Int,
    modifier: Modifier = Modifier,
    muted: Boolean = false,
) {
    val colors = TelephoneTheme.colors
    val label = stringResource(R.string.ds_unread, formatCount(unread))
    Box(
        modifier
            .heightIn(min = Tokens.Size.count)
            .widthIn(min = Tokens.Size.count)
            .background(if (muted) colors.contentAvatarFill else colors.accentFill, CircleShape)
            .padding(horizontal = Tokens.Space.x1_5)
            .clearAndSetSemantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) {
        Text(
            formatCount(unread),
            style = Tokens.Typography.captionStrong.merge(TextStyle(fontFeatureSettings = TABULAR)),
            color = if (muted) colors.textSecondary else colors.textOnAccent,
        )
    }
}

// formatCount writes a number as the person's locale writes it, grouped ("1,240").
internal fun formatCount(number: Int): String = NumberFormat.getIntegerInstance().format(number)

internal fun formatCount(number: Long): String = NumberFormat.getIntegerInstance().format(number)

// The font feature that sets every digit at one width, so a count's width changes only with its number of digits.
internal const val TABULAR = "tnum"
