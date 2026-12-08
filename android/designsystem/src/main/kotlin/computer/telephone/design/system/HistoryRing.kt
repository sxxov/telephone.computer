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
// bar, before search. Its three arms count this chat's messages: a faded arm for all the chat knows of, a filled arm
// for what is loaded, and a dashed arm after it for what is found and still loading. The ring is always a closed circle
// over that known total (the owner's ruling), so a full ring says "everything the chat knows of is here", never
// "nothing older exists": whether the phone holds older messages is the history drawer's sentence and the screen
// reader's value. The core gives the numbers, and the ring only draws them. It is an icon on its own (R-11), at the
// standalone icon's size; the bar's button around it opens the history drawer.
@Composable
fun HistoryRing(
    history: ChatHistory,
    modifier: Modifier = Modifier,
) {
    val colors = TelephoneTheme.colors
    val label = stringResource(R.string.ds_history)
    val value = describeHistory(history)
    val shares = RingShares(history)
    Canvas(
        modifier
            .size(standaloneIcon())
            .clearAndSetSemantics {
                contentDescription = label
                stateDescription = value
            },
    ) {
        val arm = Tokens.Size.ringArm.toPx()
        val inset = Offset(arm / 2, arm / 2)
        val box = Size(size.width - arm, size.height - arm)
        drawArc(
            colors.textTertiary,
            startAngle = START,
            sweepAngle = TURN,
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
            style = Stroke(arm, pathEffect = PathEffect.dashPathEffect(floatArrayOf(arm, arm))),
        )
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

// The ring's words for a screen reader: what is loaded of what the chat knows, and whether the phone has older
// messages, which the ring's closed shape does not say.
@Composable
private fun describeHistory(history: ChatHistory): String {
    if (history.total == 0L) return stringResource(R.string.ds_history_none)
    val plural = if (history.totalEstimated) R.plurals.ds_history_estimated else R.plurals.ds_history_exact
    return pluralStringResource(
        plural,
        history.total.coerceAtMost(Int.MAX_VALUE.toLong()).toInt(),
        formatCount(history.loaded),
        formatCount(history.total),
    )
}

// The ring's filled and dashed arms as shares of a whole turn, which are their shares of total. A chat with no history
// has none. The core keeps loaded and loading within total.
private class RingShares(
    history: ChatHistory,
) {
    val loaded = if (history.total > 0) history.loaded.toFloat() / history.total else 0f
    val loading = if (history.total > 0) history.loading.toFloat() / history.total else 0f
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
        Sample("Full sync finding more; complete") {
            Row(
                Modifier.padding(horizontal = Tokens.Layout.screenMarginList),
                horizontalArrangement = Arrangement.spacedBy(Tokens.Layout.item),
            ) {
                RingButton(total = 3000, loaded = 1200, loading = 1800, estimated = true, sync = HistorySync.FULL)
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
