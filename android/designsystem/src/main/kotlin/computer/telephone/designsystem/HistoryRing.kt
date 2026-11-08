package computer.telephone.designsystem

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
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.stateDescription

// HistoryRing shows how much of a chat's history is on the phone (HI-5, C155), at the top end of the conversation's
// bar, before search. Its three arms count this chat's messages: a faded arm for all the source can load, a filled arm
// for what is loaded, and a dashed arm after it for what is found and still loading. The core gives the three numbers,
// and the ring only draws them. It is an icon on its own (R-11), at the standalone icon's size; the bar's button around
// it opens the history drawer. total is every message the source can load; loaded what is on the phone; loading what is
// found and on its way.
@Composable
fun HistoryRing(
    total: Int,
    loaded: Int,
    loading: Int,
    modifier: Modifier = Modifier,
) {
    val colors = TelephoneTheme.colors
    val shares = RingShares(total, loaded, loading)
    val label = stringResource(R.string.ds_history)
    val value = stringResource(R.string.ds_history_value, formatCount(loaded), formatCount(total))
    Canvas(
        modifier
            .size(Tokens.Size.iconStandalone)
            .clearAndSetSemantics {
                contentDescription = label
                stateDescription = value
            },
    ) {
        val arm = Tokens.Size.ringArm.toPx()
        val inset = Offset(arm / 2, arm / 2)
        val box = Size(size.width - arm, size.height - arm)
        drawCircle(colors.textTertiary, radius = (size.minDimension - arm) / 2, style = Stroke(arm))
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

// The ring's arms as shares of the whole, each held inside it.
private class RingShares(
    total: Int,
    loaded: Int,
    loading: Int,
) {
    val loaded = if (total > 0) (loaded.coerceAtLeast(0).toFloat() / total).coerceAtMost(1f) else 0f
    val loading = if (total > 0) (loading.coerceAtLeast(0).toFloat() / total).coerceAtMost(1f - this.loaded) else 0f
}

// The ring starts at the top and turns clockwise, a whole turn in degrees.
private const val START = -90f
private const val TURN = 360f

@BoardPreviews
@Composable
private fun HistoryRingPreview() {
    Board(Page.Conversation) {
        Sample("In the bar's button: just linked; loading; part loaded; all loaded") {
            Row(
                Modifier.padding(horizontal = Tokens.Layout.screenMarginList),
                horizontalArrangement = Arrangement.spacedBy(Tokens.Layout.item),
            ) {
                RingButton(total = 5000, loaded = 0, loading = 600)
                RingButton(total = 5000, loaded = 1200, loading = 1800)
                RingButton(total = 5000, loaded = 3600, loading = 0)
                RingButton(total = 5000, loaded = 5000, loading = 0)
            }
        }
    }
}

@Composable
private fun RingButton(
    total: Int,
    loaded: Int,
    loading: Int,
) {
    FilledIconButton(
        onClick = {},
        colors =
            IconButtonDefaults.filledIconButtonColors(
                containerColor = TelephoneTheme.colors.surfaceBarConversation,
            ),
    ) {
        HistoryRing(total, loaded, loading)
    }
}
