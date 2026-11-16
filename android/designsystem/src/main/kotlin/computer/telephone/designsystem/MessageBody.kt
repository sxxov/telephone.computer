package computer.telephone.designsystem

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.InlineTextContent
import androidx.compose.foundation.text.appendInlineContent
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.Placeholder
import androidx.compose.ui.text.PlaceholderVerticalAlign
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.style.ResolvedTextDirection
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.LayoutDirection
import computer.telephone.coreclient.MemoryMark
import computer.telephone.coreclient.TimelineRow
import kotlin.math.ceil
import kotlin.math.floor

// MessageBody is what a message shows inside its bubble, a suggestion group or the reply sheet: the sender's name, the
// quote, the words and, at the bottom end, its meta, which WordsAndMeta lays out. time is its time as the timeline
// formats it. place is where it sits, which sets its width and its lines. As a skeleton, the person's own message draws
// its bars in skeleton.onMine.
@Composable
internal fun MessageBody(
    row: TimelineRow,
    time: String,
    modifier: Modifier = Modifier,
    place: BodyPlace = BodyPlace.Bubble,
    onMemories: () -> Unit = {},
) {
    val colors = TelephoneTheme.colors
    val quiet = if (row.fromMe) colors.textOnMineSecondary else colors.textSecondary
    val label = (if (row.edited) stringResource(R.string.ds_edited, time) else time).replace(' ', NO_BREAK_SPACE)
    val laid = remember { Laid() }
    SkeletonInk(if (row.fromMe) colors.skeletonOnMine else colors.skeletonInk) {
        BubbleColumn(fills = place.fills, modifier = modifier.semantics(mergeDescendants = true) {}) {
            if (row.senderName.isNotEmpty()) {
                SkeletonText(row.senderName, Tokens.Typography.captionStrong, quiet, lines = 1..1)
            }
            val quote = row.quote
            if (quote is TimelineRow.Quote.Message) {
                Quote(
                    quote,
                    on = if (row.fromMe) QuoteSurface.Mine else QuoteSurface.Bubble,
                    modifier =
                        Modifier.padding(
                            top = if (row.senderName.isEmpty()) Tokens.Space.x0 else Tokens.Layout.bubbleNameToQuote,
                            bottom = Tokens.Layout.bubbleQuoteToText,
                        ),
                )
            }
            WordsAndMeta(
                laid = laid,
                words = { Words(row, quiet, laid, place.lines) },
                meta = { Meta(row, label, quiet, onMemories) },
            )
        }
    }
}

// The words: the message's, or the notice of a deleted one after its mark.
@Composable
private fun Words(
    row: TimelineRow,
    quiet: Color,
    laid: Laid,
    lines: Int,
) {
    val colors = TelephoneTheme.colors
    val notice = stringResource(if (row.fromMe) R.string.ds_deleted_mine else R.string.ds_deleted_theirs)
    val text =
        buildAnnotatedString {
            if (row.deleted) {
                withStyle(SpanStyle(color = quiet, fontStyle = FontStyle.Italic)) {
                    appendInlineContent(DELETED)
                    append(' ')
                    append(notice)
                }
            } else {
                append(row.text)
            }
        }
    val em = Tokens.Typography.body.fontSize
    Text(
        text = text,
        style = Tokens.Typography.body,
        color = if (row.fromMe) colors.textOnMine else colors.textPrimary,
        inlineContent =
            mapOf(
                DELETED to
                    InlineTextContent(Placeholder(em, em, PlaceholderVerticalAlign.TextCenter)) {
                        Icon(Symbols.block, contentDescription = null, tint = quiet)
                    },
            ),
        maxLines = lines,
        overflow = TextOverflow.Ellipsis,
        onTextLayout = { laid.value = it },
        modifier = Modifier.skeleton(skeletonActive(), laid, skeletonInk()),
    )
}

// The words and their meta as one layout, as WhatsApp sets them (CH-12): the meta at the end of the words' last line
// when it fits there, an em of the time's type after the words, and otherwise on a line of its own under them. A
// status change never moves a line, since the meta's width is the same at every status. The words take the width of
// their widest line, where the system's Text takes all it is offered once it wraps, so a bubble of two short lines is
// no wider than they are, and at least the width offered as the least (the parts above, or the container when the body
// fills it), so the meta takes the bubble's end. laid is the words' layout, set while they measure.
@Composable
private fun WordsAndMeta(
    laid: Laid,
    words: @Composable () -> Unit,
    meta: @Composable () -> Unit,
) {
    val gap =
        with(LocalDensity.current) {
            Tokens.Typography.micro.fontSize
                .roundToPx()
        }
    Layout(contents = listOf(words, meta)) { (wordsSlot, metaSlot), constraints ->
        val placedWords = wordsSlot.single().measure(constraints.copy(minWidth = 0))
        val placedMeta = metaSlot.single().measure(Constraints())
        val lines = lines(laid.value, placedWords.width, layoutDirection)
        val besideLast = lines.endFree && lines.last + gap + placedMeta.width <= constraints.maxWidth
        val width =
            maxOf(lines.widest, if (besideLast) lines.last + gap + placedMeta.width else placedMeta.width)
                .coerceIn(constraints.minWidth, constraints.maxWidth)
        val height = if (besideLast) placedWords.height else placedWords.height + placedMeta.height
        layout(width, height) {
            val start = if (layoutDirection == LayoutDirection.Rtl) width - lines.widest else 0
            placedWords.place(start - lines.left, 0)
            placedMeta.placeRelative(width - placedMeta.width, height - placedMeta.height)
        }
    }
}

// A text's lines as WordsAndMeta lays them, in pixels: the left edge of the leftmost, the widest's width and the
// last's; and endFree, whether the last line reads the way the layout does, so the room at its end is where the meta
// sits, which a last line cut short by an ellipsis leaves none of.
private class Lines(
    val left: Int,
    val widest: Int,
    val last: Int,
    val endFree: Boolean,
)

private fun lines(
    text: TextLayoutResult?,
    width: Int,
    direction: LayoutDirection,
): Lines {
    if (text == null || text.lineCount == 0) return Lines(left = 0, widest = width, last = width, endFree = true)
    val all = 0 until text.lineCount
    val left = floor(all.minOf { text.getLineLeft(it) }).toInt()
    val right = ceil(all.maxOf { text.getLineRight(it) }).toInt()
    val end = text.lineCount - 1
    val rtl = text.getParagraphDirection(text.getLineStart(end)) == ResolvedTextDirection.Rtl
    return Lines(
        left = left,
        widest = (right - left).coerceAtMost(width),
        last = ceil(text.getLineRight(end) - text.getLineLeft(end)).toInt(),
        endFree = rtl == (direction == LayoutDirection.Rtl) && !text.hasVisualOverflow,
    )
}

// The meta: the memory mark, the time (and Edited before it), and the person's own status, at the words' end. A
// failed send's mark is beside the bubble, with its Retry; its room here keeps the meta's width.
@Composable
private fun Meta(
    row: TimelineRow,
    label: String,
    quiet: Color,
    onMemories: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val em =
        with(LocalDensity.current) {
            Tokens.Typography.micro.fontSize
                .toDp()
        }
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        when (row.memory) {
            MemoryMark.NONE -> {
                Unit
            }

            MemoryMark.PENDING -> {
                Spacer(Modifier.width(em))
            }

            MemoryMark.MARKED -> {
                Icon(
                    Symbols.autoAwesome,
                    contentDescription = stringResource(R.string.ds_memories),
                    tint = quiet,
                    modifier = Modifier.size(em).clickable(role = Role.Button, onClick = onMemories),
                )
            }
        }
        val prefix = if (row.memory == MemoryMark.NONE) "" else NARROW_NO_BREAK_SPACE.toString()
        SkeletonText(prefix + label, Tokens.Typography.micro, quiet, lines = 1..1)
        if (row.fromMe) {
            // A skeleton keeps the mark's room, and draws no mark in it.
            if (row.status.failed || skeletonActive()) {
                Text(STATUS_ROOM, style = Tokens.Typography.micro, color = Color.Transparent)
            } else {
                MessageStatusMark(row.status, MarkSurface.Mine)
            }
        }
    }
}

// A bubble's column: as wide as its widest line, given the room its row leaves, and each part above the words offered
// that width, so a quote spans the bubble while the words keep their own wrap. The words are offered the parts' width
// as their least, so their meta takes the bubble's end.
@Composable
private fun BubbleColumn(
    fills: Boolean,
    modifier: Modifier = Modifier,
    content: @Composable () -> Unit,
) {
    Layout(content, modifier) { measurables, constraints ->
        val above = measurables.dropLast(1)
        val widest = above.maxOfOrNull { it.maxIntrinsicWidth(Constraints.Infinity) } ?: 0
        val least =
            if (fills && constraints.hasBoundedWidth) {
                constraints.maxWidth
            } else {
                widest.coerceIn(constraints.minWidth, constraints.maxWidth)
            }
        val words = measurables.last().measure(constraints.copy(minWidth = least))
        val width = maxOf(words.width, least)
        val placed = above.map { it.measure(Constraints.fixedWidth(width)) }
        layout(width, placed.sumOf { it.height } + words.height) {
            var top = 0
            placed.forEach {
                it.placeRelative(0, top)
                top += it.height
            }
            words.placeRelative(0, top)
        }
    }
}

private const val DELETED = "deleted"
private const val NO_BREAK_SPACE = '\u00A0'
private const val NARROW_NO_BREAK_SPACE = '\u202F'
