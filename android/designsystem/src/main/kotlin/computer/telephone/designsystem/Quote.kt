package computer.telephone.designsystem

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import computer.telephone.coreclient.MediaKind
import computer.telephone.coreclient.MessageSummary
import computer.telephone.coreclient.TimelineRow

// Quote is a quoted message (CH-5): a bar at its leading edge and the sender, or You for the person's own, and a line
// of what they said, on a fill one step from what it sits in, as wide as it is given. A reply's quote in its bubble,
// the reply strip's and a real reply in the suggestions are all this.
@Composable
fun Quote(
    quote: TimelineRow.Quote.Message,
    on: QuoteSurface,
    modifier: Modifier = Modifier,
) {
    val colors = TelephoneTheme.colors
    val fill =
        when (on) {
            QuoteSurface.Bubble -> colors.surfaceConversationReply
            QuoteSurface.Mine -> colors.surfaceConversationQuoteOnMine
            QuoteSurface.Strip -> Color.Transparent
        }
    val ink = if (on == QuoteSurface.Mine) colors.textOnMine else colors.textPrimary
    Row(
        modifier
            .height(IntrinsicSize.Min)
            .clip(RoundedCornerShape(Tokens.Radius.quote))
            .background(fill)
            .semantics(mergeDescendants = true) {},
    ) {
        Box(
            Modifier
                .width(Tokens.Size.quoteBar)
                .fillMaxHeight()
                .background(if (on == QuoteSurface.Mine) colors.textOnMineSecondary else colors.textSecondary),
        )
        Column(
            Modifier
                .weight(1f)
                .padding(horizontal = Tokens.Space.x2, vertical = Tokens.Space.x1),
        ) {
            Text(
                if (quote.summary.fromMe) stringResource(R.string.ds_you) else quote.summary.senderName,
                style = Tokens.Typography.captionStrong,
                color = ink,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                quote.summary.text,
                style = Tokens.Typography.caption,
                color = ink,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.fillMaxWidth(),
            )
        }
    }
}

// What a quote sits in, which decides its colours.
enum class QuoteSurface {
    // An incoming bubble, a suggestion group or the reply sheet: the reply step, lighter than the bubble.
    Bubble,

    // The person's own bubble: its ink, faint.
    Mine,

    // The reply strip, which is its fill: none of its own.
    Strip,
}

// A message in one line, of text alone, as the boards' quotes and previews build theirs.
internal fun sampleSummary(
    text: String,
    senderName: String = "",
    fromMe: Boolean = false,
): MessageSummary = MessageSummary(senderName = senderName, fromMe = fromMe, text = text, mediaKind = MediaKind.NONE)
