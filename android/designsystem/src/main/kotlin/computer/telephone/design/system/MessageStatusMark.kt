package computer.telephone.design.system

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.unit.Dp
import computer.telephone.core.client.MessageStatus

// MessageStatusMark is the mark beside the time of the person's own message, as WhatsApp draws it (CH-4): a clock while
// it is on its way, one tick once the network has it, two once it reached the recipient, and two at full strength once
// read. A read message is told apart by strength, not by a hue (C135). A failed send is a red mark. The core decides
// the status; this is its one drawing, in the bubble and in the chat list row's preview alike. It is an em of the text
// beside it high (R-11) and STATUS_ROOM wide at every status, so a status change never moves the words around it
// (CH-12).
@Composable
fun MessageStatusMark(
    status: MessageStatus,
    on: MarkSurface,
    modifier: Modifier = Modifier,
) {
    val colors = TelephoneTheme.colors
    val style = if (on == MarkSurface.Mine) Tokens.Typography.micro else Tokens.Typography.supporting
    val em = with(LocalDensity.current) { style.fontSize.toDp() }
    val quiet = if (on == MarkSurface.Mine) colors.textOnMineSecondary else colors.textSecondary
    val strong = if (on == MarkSurface.Mine) colors.textOnMine else colors.textPrimary
    val label = stringResource(pickStatusLabelResource(status))
    Box(
        modifier = modifier.clearAndSetSemantics { contentDescription = label },
        contentAlignment = if (on == MarkSurface.Mine) Alignment.CenterEnd else Alignment.CenterStart,
    ) {
        Text(STATUS_ROOM, style = style, color = Color.Transparent)
        when (status) {
            MessageStatus.SENT -> {
                Ticks(count = 1, em = em, ink = quiet)
            }

            MessageStatus.DELIVERED -> {
                Ticks(count = 2, em = em, ink = quiet)
            }

            MessageStatus.READ -> {
                Ticks(count = 2, em = em, ink = strong)
            }

            MessageStatus.FAILED_RETRYABLE, MessageStatus.FAILED_PERMANENT -> {
                Glyph(Symbols.error, em = em, ink = colors.statusFailure)
            }

            MessageStatus.PENDING, MessageStatus.WAITING_NETWORK, MessageStatus.UNKNOWN -> {
                Glyph(Symbols.schedule, em = em, ink = quiet)
            }
        }
    }
}

// Whether sending the message failed, for good or for now: its mark is beside the bubble, with its Retry.
internal val MessageStatus.failed: Boolean
    get() = this == MessageStatus.FAILED_RETRYABLE || this == MessageStatus.FAILED_PERMANENT

// What a status mark sits on, which decides its colours and its size.
enum class MarkSurface {
    // The person's own bubble, beside its time.
    Mine,

    // A page, beside a chat list row's preview.
    Page,
}

// The room the mark takes beside its text, as a run of spaces: one and a half ems for the double tick, the widest
// mark, and a thin space between it and the words: after the time in a bubble, before the preview in a chat list row.
// The word joiner keeps the last space from hanging off the line unmeasured.
internal const val STATUS_ROOM = "\u2009\u2003\u2002\u2060"

private fun pickStatusLabelResource(status: MessageStatus) =
    when (status) {
        MessageStatus.SENT -> R.string.ds_status_sent
        MessageStatus.DELIVERED -> R.string.ds_status_delivered
        MessageStatus.READ -> R.string.ds_status_read
        MessageStatus.FAILED_RETRYABLE, MessageStatus.FAILED_PERMANENT -> R.string.ds_status_not_sent
        MessageStatus.PENDING, MessageStatus.WAITING_NETWORK, MessageStatus.UNKNOWN -> R.string.ds_status_sending
    }

// A symbol in the mark's place, an em high, centred in the mark's em and a half.
@Composable
private fun Glyph(
    symbol: ImageVector,
    em: Dp,
    ink: Color,
) {
    Box(Modifier.size(width = em * MARK_WIDTH, height = em), contentAlignment = Alignment.Center) {
        Icon(symbol, contentDescription = null, tint = ink, modifier = Modifier.size(em))
    }
}

// One tick or two, as strokes in a box an em and a half wide: each tick a short arm down to the right and a long one
// up, and the second tick's short arm hidden behind the first's long one, as WhatsApp's pair is. The single tick sits
// where the pair's second does, so the mark ends at the same edge whatever its count. The points are in ems across and
// shares of the height down.
@Composable
private fun Ticks(
    count: Int,
    em: Dp,
    ink: Color,
) {
    Canvas(Modifier.size(width = em * MARK_WIDTH, height = em * TICK_HEIGHT)) {
        val unit = size.width / MARK_WIDTH
        val height = size.height
        val path = Path()
        if (count == 2) {
            path.moveTo(x = unit * 0.04f, y = height * 0.55f)
            path.lineTo(x = unit * 0.3f, y = height)
            path.lineTo(x = unit * 0.88f, y = 0f)
        }
        val second = unit * SECOND_TICK
        if (count == 2) {
            path.moveTo(x = second + unit * 0.17f, y = height * 0.78f)
        } else {
            path.moveTo(x = second + unit * 0.04f, y = height * 0.55f)
        }
        path.lineTo(x = second + unit * 0.3f, y = height)
        path.lineTo(x = second + unit * 0.88f, y = 0f)
        drawPath(path, ink, style = Stroke(width = unit * STROKE, cap = StrokeCap.Round, join = StrokeJoin.Round))
    }
}

// The mark's width and the ticks' height, in ems, the ticks' stroke, as a share of an em, and how far, in ems, the
// second tick is from the first.
private const val MARK_WIDTH = 1.5f
private const val TICK_HEIGHT = 0.7f
private const val STROKE = 0.11f
private const val SECOND_TICK = 0.5f
