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
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.style.TextOverflow
import computer.telephone.coreclient.MediaKind
import computer.telephone.coreclient.MessageSummary
import computer.telephone.coreclient.TimelineRow

// Quote is a quoted message (CH-5): a bar at its leading edge and the sender, or You for the person's own, and a line
// of what they said (SummaryLine), on a fill one step from what it sits in, as wide as it is given. A reply's quote in
// its bubble, the reply strip's and a real reply in the suggestions are all this. summary is the quoted message in one
// line, as the core composes it.
@Composable
fun Quote(
    summary: MessageSummary,
    on: QuoteSurface,
    modifier: Modifier = Modifier,
) {
    QuoteBox(summary, on, modifier)
}

// A reply's quote as the core sends it; Empty shows none. Unknown, a reply to a message the phone does not hold yet, is
// the quote with no words: each of its lines keeps its height, so the message's arrival fills it in place.
@Composable
internal fun Quote(
    quote: TimelineRow.Quote,
    on: QuoteSurface,
    modifier: Modifier = Modifier,
) {
    when (quote) {
        is TimelineRow.Quote.Message -> QuoteBox(quote.summary, on, modifier)
        TimelineRow.Quote.Unknown -> QuoteBox(null, on, modifier)
        TimelineRow.Quote.Empty -> Unit
    }
}

// The quote of summary, or with none, its bar and fill at its height.
@Composable
private fun QuoteBox(
    summary: MessageSummary?,
    on: QuoteSurface,
    modifier: Modifier,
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
                when {
                    summary == null -> ""
                    summary.fromMe -> stringResource(R.string.ds_you)
                    else -> summary.senderName
                },
                style = Tokens.Typography.captionStrong,
                color = ink,
                minLines = 1,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            val line = Tokens.Typography.caption.copy(color = ink)
            if (summary != null) {
                SummaryLine(summary, line, Modifier.fillMaxWidth())
            } else {
                SkeletonText(AnnotatedString(""), line, Modifier.fillMaxWidth(), lines = 1..1)
            }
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

// A message in one line, as the boards' quotes and previews build theirs: of text alone unless a kind is given.
internal fun sampleSummary(
    text: String,
    senderName: String = "",
    fromMe: Boolean = false,
    kind: MediaKind = MediaKind.NONE,
    durationMs: Int = 0,
): MessageSummary =
    MessageSummary(senderName = senderName, fromMe = fromMe, text = text, mediaKind = kind, durationMs = durationMs)

@BoardPreviews
@Composable
private fun QuotePreview() {
    Board(Page.Conversation) {
        Sample("A reply quoting words") {
            Reply(TimelineRow.Quote.Message(sampleSummary("Lunch at 12?", senderName = "Aisyah Rahman")))
        }
        Sample("A reply quoting a photo with no caption, as tall") {
            Reply(TimelineRow.Quote.Message(sampleSummary("", senderName = "Aisyah Rahman", kind = MediaKind.PHOTO)))
        }
        Sample("A reply to a message not on this phone yet: the quote at its height, with no words") {
            Reply(TimelineRow.Quote.Unknown)
        }
        Sample("Quotes of a voice note, a document, and the person's own sticker") {
            Column(Modifier.padding(horizontal = Tokens.Layout.screenMarginList)) {
                val voice = sampleSummary("", fromMe = true, kind = MediaKind.VOICE, durationMs = 7_000)
                val document = sampleSummary("Quarterly report.pdf", senderName = "Wei Jie", kind = MediaKind.DOCUMENT)
                val sticker = sampleSummary("", fromMe = true, kind = MediaKind.STICKER)
                Bubble(sampleRow("Got it").copy(quote = TimelineRow.Quote.Message(voice)), "13:01")
                Bubble(
                    sampleRow(
                        "Thanks, reading it now",
                        fromMe = true,
                    ).copy(quote = TimelineRow.Quote.Message(document)),
                    "13:02",
                )
                Bubble(sampleRow("😂").copy(quote = TimelineRow.Quote.Message(sticker)), "13:03")
            }
        }
    }
}

// The same reply under each kind of quote, so those samples are the same height.
@Composable
private fun Reply(quote: TimelineRow.Quote) {
    Column(Modifier.padding(horizontal = Tokens.Layout.screenMarginList)) {
        Bubble(sampleRow("Sounds good", fromMe = true).copy(quote = quote), "12:10")
    }
}
