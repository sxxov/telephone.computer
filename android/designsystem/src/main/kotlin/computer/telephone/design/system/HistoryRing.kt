package computer.telephone.design.system

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.stateDescription
import computer.telephone.core.client.ChatHistory
import computer.telephone.core.client.HistorySync

// HistoryRing shows how much of a chat's history is on the phone (HI-5, C155), at the top end of the conversation's
// bar, before search. Its three arms count this chat's messages: a faded arm for all the source has shown, a filled
// arm for what is loaded, and a dashed arm after it for what is found and still loading. While the source may hold
// more than it has shown, which is always so for WhatsApp until the phone says it has no more, the ring is open: the
// arms end short of a gap, and a closed ring says that nothing older is left. The core gives the numbers, and the ring
// only draws them. It is an icon on its own (R-11), at the standalone icon's size; the bar's button around it opens
// the history drawer.
@Composable
fun HistoryRing(
    history: ChatHistory,
    modifier: Modifier = Modifier,
) {
    val colors = TelephoneTheme.colors
    val label = stringResource(R.string.ds_history)
    val value = describeHistory(history)
    ContentSwitch(
        RingGap.read(history),
        modifier.clearAndSetSemantics {
            contentDescription = label
            stateDescription = value
        },
    ) { gap ->
        val shares = RingShares(history, gap)
        Canvas(Modifier.size(standaloneIcon())) {
            val arm = Tokens.Size.ringArm.toPx()
            val inset = Offset(arm / 2, arm / 2)
            val box = Size(size.width - arm, size.height - arm)
            val dashed = Stroke(arm, pathEffect = PathEffect.dashPathEffect(floatArrayOf(arm, arm)))
            drawArc(
                colors.textTertiary,
                startAngle = START,
                sweepAngle = shares.span * TURN,
                useCenter = false,
                topLeft = inset,
                size = box,
                style = Stroke(arm),
            )
            drawArc(
                colors.textSecondary,
                startAngle = START + shares.loaded * TURN,
                sweepAngle = shares.loading * TURN,
                useCenter = false,
                topLeft = inset,
                size = box,
                style = dashed,
            )
            if (gap == RingGap.Asking) {
                drawArc(
                    colors.textSecondary,
                    startAngle = START + shares.span * TURN,
                    sweepAngle = (1f - shares.span) * TURN,
                    useCenter = false,
                    topLeft = inset,
                    size = box,
                    style = dashed,
                )
            }
            drawArc(
                colors.textPrimary,
                startAngle = START,
                sweepAngle = shares.loaded * TURN,
                useCenter = false,
                topLeft = inset,
                size = box,
                style = Stroke(arm, cap = StrokeCap.Round),
            )
        }
    }
}

// What the ring's last stretch says: nothing older is left, the phone may hold more, or the chat is asking for it.
private enum class RingGap {
    Closed,
    Open,
    Asking,
    ;

    companion object {
        fun read(history: ChatHistory): RingGap =
            when {
                !history.totalEstimated -> Closed
                history.sync == HistorySync.FULL -> Asking
                else -> Open
            }
    }
}

// The ring's words for a screen reader, with the count on the phone.
@Composable
private fun describeHistory(history: ChatHistory): String {
    val count = formatCount(history.loaded)
    val plural = if (history.totalEstimated) R.plurals.ds_history_estimated else R.plurals.ds_history_exact
    return pluralStringResource(plural, history.loaded.coerceAtMost(Int.MAX_VALUE.toLong()).toInt(), count)
}

// The ring's arms as shares of a turn: the faded arm's span, and the filled and dashed arms within it, which are shares
// of total. A chat with no history has none. The core keeps loaded and loading within total.
private class RingShares(
    history: ChatHistory,
    gap: RingGap,
) {
    val span = if (gap == RingGap.Closed) 1f else 1f - Tokens.Share.ringOpenGap
    val loaded = if (history.total > 0) span * history.loaded.toFloat() / history.total else 0f
    val loading = if (history.total > 0) span * history.loading.toFloat() / history.total else 0f
}

// The ring starts at the top and turns clockwise, a whole turn in degrees.
private const val START = -90f
private const val TURN = 360f

@BoardPreviews
@Composable
private fun HistoryRingPreview() {
    Board(Page.Conversation) {
        Sample("No history; buffer draining; drained, more on the phone") {
            Row(
                Modifier.padding(horizontal = Tokens.Layout.screenMarginList),
                horizontalArrangement = Arrangement.spacedBy(Tokens.Layout.item),
            ) {
                RingButton(total = 0, loaded = 0, loading = 0, estimated = false)
                RingButton(total = 2000, loaded = 1200, loading = 800, estimated = true)
                RingButton(total = 2000, loaded = 2000, loading = 0, estimated = true)
            }
        }
        Sample("Asking for more (full sync); complete") {
            Row(
                Modifier.padding(horizontal = Tokens.Layout.screenMarginList),
                horizontalArrangement = Arrangement.spacedBy(Tokens.Layout.item),
            ) {
                RingButton(total = 2000, loaded = 2000, loading = 0, estimated = true, sync = HistorySync.FULL)
                RingButton(total = 5000, loaded = 5000, loading = 0, estimated = false)
            }
        }
    }
}

@Composable
private fun RingButton(
    total: Long,
    loaded: Long,
    loading: Long,
    estimated: Boolean,
    sync: HistorySync = HistorySync.DEFAULT,
) {
    FilledIconButton(
        onClick = {},
        colors =
            IconButtonDefaults.filledIconButtonColors(
                containerColor = TelephoneTheme.colors.surfaceBarConversation,
            ),
    ) {
        HistoryRing(
            ChatHistory(total = total, loaded = loaded, loading = loading, totalEstimated = estimated, sync = sync),
        )
    }
}
