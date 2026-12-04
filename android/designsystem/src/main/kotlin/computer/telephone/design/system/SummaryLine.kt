package computer.telephone.design.system

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.InlineTextContent
import androidx.compose.foundation.text.appendInlineContent
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.IntrinsicMeasurable
import androidx.compose.ui.layout.IntrinsicMeasureScope
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.Measurable
import androidx.compose.ui.layout.MeasureResult
import androidx.compose.ui.layout.MeasureScope
import androidx.compose.ui.layout.MultiContentMeasurePolicy
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.Placeholder
import androidx.compose.ui.text.PlaceholderVerticalAlign
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.TextUnit
import computer.telephone.core.client.MediaKind
import computer.telephone.core.client.MessageSummary

// SummaryLine is a message in one run of text, as the core's MessageSummary carries it and as WhatsApp writes it in the
// chat list's preview and a reply's quote (C150): a media message's glyph before its caption, or before the app's word
// for its kind where it has none; a voice note's length; and for a message deleted for everyone, the notice in its
// place. preview writes it as the chat list's preview does: the sender's name first, where the core names one, and
// before the person's own message the room its status mark takes (STATUS_ROOM), which the caller draws the mark over,
// so a second line wraps to the leading edge. The glyphs are in the text, an em square on its line's centre, so a line
// of media is as tall as a line of words; the caller sets its type and ink (style, with its colour) and lines, and
// inside an active Skeleton each line is a bar. A voice note's length is the line's news, so where the whole line
// overflows its lines, it is the glyph and the length.
@Composable
fun SummaryLine(
    summary: MessageSummary,
    style: TextStyle,
    modifier: Modifier = Modifier,
    preview: Boolean = false,
    lines: IntRange = 1..1,
) {
    val glyph = if (summary.deleted) Symbols.block else pickGlyph(summary.mediaKind)
    val notice = deletedNotice(summary.fromMe)
    val inline = glyph?.let { mapOf(GLYPH to makeInlineGlyph(it, style.fontSize, style.color)) }.orEmpty()
    val line = { words: String ->
        buildAnnotatedString {
            if (preview && summary.fromMe) append(STATUS_ROOM)
            if (preview && summary.senderName.isNotEmpty()) {
                append(summary.senderName)
                append(": ")
            }
            when {
                summary.deleted -> {
                    appendDeleted(notice, style.color)
                }

                glyph != null -> {
                    appendInlineContent(GLYPH)
                    append(' ')
                    append(words)
                }

                else -> {
                    append(words)
                }
            }
        }
    }
    if (summary.mediaKind != MediaKind.VOICE || summary.deleted) {
        SkeletonText(line(resolveSummaryText(summary)), style, modifier, lines = lines, inlineContent = inline)
        return
    }
    val whole = line(resolveSummaryText(summary))
    Layout(
        contents =
            listOf(
                { SkeletonText(whole, style, lines = lines, inlineContent = inline) },
                { SkeletonText(whole, style, lines = lines.first..Int.MAX_VALUE, inlineContent = inline) },
                {
                    SkeletonText(
                        line(formatVoiceDuration(summary.durationMs)),
                        style,
                        lines = lines,
                        inlineContent = inline,
                    )
                },
            ),
        modifier = modifier,
        measurePolicy = WholeOrLength,
    )
}

// A voice note's line: the whole line where its lines hold it, else the glyph and the length. Its parts: the whole line
// at the lines, the whole line with no limit, never drawn, and the glyph and the length. Where the second is taller,
// the lines cut the whole line. Chosen in the one measure pass, so no frame draws it cut short. Asked its own size
// (a bubble asks how wide its parts would be), it is the whole line's.
private object WholeOrLength : MultiContentMeasurePolicy {
    override fun MeasureScope.measure(
        measurables: List<List<Measurable>>,
        constraints: Constraints,
    ): MeasureResult {
        val (limited, unlimited, glyphAndLength) = measurables
        val wholeLine = limited.single().measure(constraints)
        val uncut = unlimited.single().measure(constraints.copy(maxHeight = Constraints.Infinity))
        val placeable = if (uncut.height > wholeLine.height) glyphAndLength.single().measure(constraints) else wholeLine
        return layout(placeable.width, placeable.height) { placeable.place(0, 0) }
    }

    override fun IntrinsicMeasureScope.minIntrinsicWidth(
        measurables: List<List<IntrinsicMeasurable>>,
        height: Int,
    ): Int = measurables.first().single().minIntrinsicWidth(height)

    override fun IntrinsicMeasureScope.maxIntrinsicWidth(
        measurables: List<List<IntrinsicMeasurable>>,
        height: Int,
    ): Int = measurables.first().single().maxIntrinsicWidth(height)

    override fun IntrinsicMeasureScope.minIntrinsicHeight(
        measurables: List<List<IntrinsicMeasurable>>,
        width: Int,
    ): Int = measurables.first().single().minIntrinsicHeight(width)

    override fun IntrinsicMeasureScope.maxIntrinsicHeight(
        measurables: List<List<IntrinsicMeasurable>>,
        width: Int,
    ): Int = measurables.first().single().maxIntrinsicHeight(width)
}

// The notice a message deleted for everyone shows in place of its words: "You deleted this message" for the person's
// own.
@Composable
internal fun deletedNotice(fromMe: Boolean): String =
    stringResource(if (fromMe) R.string.ds_deleted_mine else R.string.ds_deleted_theirs)

// The notice after its glyph, in italics and in ink, as the bubble, the preview and a quote write it; deletedGlyph is
// the inline content that draws its glyph.
internal fun AnnotatedString.Builder.appendDeleted(
    notice: String,
    ink: Color,
) {
    withStyle(SpanStyle(color = ink, fontStyle = FontStyle.Italic)) {
        appendInlineContent(GLYPH)
        append(' ')
        append(notice)
    }
}

// The inline content of a text with appendDeleted's notice: its glyph, an em of the text's type, in ink.
internal fun makeDeletedGlyph(
    em: TextUnit,
    ink: Color,
): Map<String, InlineTextContent> = mapOf(GLYPH to makeInlineGlyph(Symbols.block, em, ink))

// A glyph inside a line of text: an em square of the line's type on its centre, in ink.
private fun makeInlineGlyph(
    symbol: ImageVector,
    em: TextUnit,
    ink: Color,
): InlineTextContent =
    InlineTextContent(Placeholder(em, em, PlaceholderVerticalAlign.TextCenter)) {
        Icon(symbol, contentDescription = null, tint = ink)
    }

@Composable
private fun resolveSummaryText(summary: MessageSummary): String {
    if (summary.mediaKind != MediaKind.VOICE && summary.text.isNotEmpty()) return summary.text
    return when (summary.mediaKind) {
        MediaKind.NONE -> summary.text
        MediaKind.PHOTO -> stringResource(R.string.ds_kind_photo)
        MediaKind.VIDEO -> stringResource(R.string.ds_kind_video)
        MediaKind.VOICE -> stringResource(R.string.ds_kind_voice, formatVoiceDuration(summary.durationMs))
        MediaKind.AUDIO -> stringResource(R.string.ds_kind_audio)
        MediaKind.DOCUMENT -> stringResource(R.string.ds_kind_document)
        MediaKind.STICKER -> stringResource(R.string.ds_kind_sticker)
        MediaKind.GIF -> stringResource(R.string.ds_kind_gif)
        MediaKind.CONTACT -> stringResource(R.string.ds_kind_contact)
        MediaKind.LOCATION -> stringResource(R.string.ds_kind_location)
    }
}

// A voice note's length as the source writes it, minutes and two-digit seconds ("0:07"), to the nearest second.
private fun formatVoiceDuration(durationMs: Int): String {
    val seconds = (durationMs + MS_PER_SECOND / 2) / MS_PER_SECOND
    return "%d:%02d".format(seconds / SECONDS_PER_MINUTE, seconds % SECONDS_PER_MINUTE)
}

// The kind's glyph, or none for text alone.
private fun pickGlyph(kind: MediaKind): ImageVector? =
    when (kind) {
        MediaKind.NONE -> null
        MediaKind.PHOTO -> Symbols.photoCamera
        MediaKind.VIDEO -> Symbols.videocam
        MediaKind.VOICE -> Symbols.mic
        MediaKind.AUDIO -> Symbols.headphones
        MediaKind.DOCUMENT -> Symbols.description
        MediaKind.STICKER -> Symbols.sticker
        MediaKind.GIF -> Symbols.gifBox
        MediaKind.CONTACT -> Symbols.person
        MediaKind.LOCATION -> Symbols.locationOn
    }

@BoardPreviews
@Composable
private fun SummaryLinePreview() {
    Board(Page.Screen) {
        Sample("Each kind with no caption: its glyph and its word") {
            Lines(
                MediaKind.entries
                    .filter { it != MediaKind.NONE && it != MediaKind.VOICE }
                    .map { makeSampleSummary("", kind = it) },
            )
        }
        Sample("A caption, a file name and a contact's name in place of the word; a voice note's length") {
            Lines(
                listOf(
                    makeSampleSummary("look at this view", kind = MediaKind.PHOTO),
                    makeSampleSummary("Quarterly report.pdf", kind = MediaKind.DOCUMENT),
                    makeSampleSummary("Aisyah Rahman", kind = MediaKind.CONTACT),
                    makeSampleSummary("", kind = MediaKind.VOICE, durationMs = 7_000),
                    makeSampleSummary("", kind = MediaKind.VOICE, durationMs = 192_000),
                ),
            )
        }
        Sample("Deleted for everyone: someone's, and the person's own") {
            Lines(
                listOf(
                    makeSampleSummary("").copy(deleted = true),
                    makeSampleSummary("", fromMe = true).copy(deleted = true),
                ),
            )
        }
        Sample("In a group, after the sender's name; words alone, where the core names no sender") {
            Lines(
                listOf(
                    makeSampleSummary("", senderName = "Mum", kind = MediaKind.PHOTO),
                    makeSampleSummary("Dinner at 7, don't be late", senderName = "Mum"),
                    makeSampleSummary("Dinner at 7, don't be late"),
                ),
                preview = true,
            )
        }
    }
}

// Lines in the chat list's preview type, one under another.
@Composable
private fun Lines(
    summaries: List<MessageSummary>,
    preview: Boolean = false,
) {
    Column(
        Modifier.fillMaxWidth().padding(horizontal = Tokens.Layout.screenMarginList),
        verticalArrangement = Arrangement.spacedBy(Tokens.Space.x2),
    ) {
        summaries.forEach {
            SummaryLine(
                it,
                Tokens.Typography.supporting.copy(color = TelephoneTheme.colors.textSecondary),
                preview = preview,
            )
        }
    }
}

private const val GLYPH = "glyph"
private const val MS_PER_SECOND = 1000
private const val SECONDS_PER_MINUTE = 60
