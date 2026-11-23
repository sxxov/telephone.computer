package computer.telephone.design.system

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.unit.offset

// ConversationColumn is a conversation under its bar (RFC 6.4): the timeline over the bottom inset, which is the reply
// over the composer. It fills the height it is given. The composer is measured first, at its own height. The reply is
// offered the room the composer leaves, less the timeline's kept lines (Count.timelineKeptLines of body type in a
// bubble, with the gaps around it), which ReplySheet keeps to: the composer stays in view whatever the reply answers,
// and the timeline never shrinks to a sliver. The reply and the composer are Space.x2 apart, a gap that grows with the
// reply from nothing, so it moves with the reply's own motion. The timeline takes exactly the rest. All of it is
// measured in one pass, so the timeline shrinks in the same frame as the reply grows or the keyboard rises.
@Composable
fun ConversationColumn(
    timeline: @Composable () -> Unit,
    reply: @Composable () -> Unit,
    composer: @Composable () -> Unit,
    modifier: Modifier = Modifier,
) {
    Layout(
        contents = listOf({ Box { timeline() } }, { Box { reply() } }, { Box { composer() } }, { KeptLines() }),
        modifier = modifier,
    ) { slots, constraints ->
        val (timelineSlot, replySlot, composerSlot) = slots
        val free = constraints.copy(minWidth = 0, minHeight = 0)
        val placedComposer = composerSlot.single().measure(free)
        val kept = slots[KEPT].single().measure(free)
        val gap = Tokens.Space.x2.roundToPx()
        val placedReply =
            replySlot.single().measure(free.offset(vertical = -(placedComposer.height + kept.height + gap)))
        val replyGap = minOf(gap, placedReply.height)
        val rest = (constraints.maxHeight - placedComposer.height - placedReply.height - replyGap).coerceAtLeast(0)
        val placedTimeline = timelineSlot.single().measure(free.copy(minHeight = rest, maxHeight = rest))
        layout(constraints.maxWidth, constraints.maxHeight) {
            placedTimeline.placeRelative(0, 0)
            placedReply.placeRelative(0, rest)
            placedComposer.placeRelative(0, rest + placedReply.height + replyGap)
        }
    }
}

// Where the kept lines are among the column's parts: after the timeline, the reply and the composer.
private const val KEPT = 3

// The room the timeline keeps above the reply, measured and never drawn: its kept lines of body type, in a bubble's
// padding, with the gap before a run above and the timeline's own Space.x2 at its end below.
@Composable
private fun KeptLines() {
    Text(
        " ",
        style = Tokens.Typography.body,
        minLines = Tokens.Count.timelineKeptLines,
        modifier =
            Modifier.padding(
                top = Tokens.Layout.bubblePadV + Tokens.Layout.bubbleBetweenRuns,
                bottom = Tokens.Layout.bubblePadV + Tokens.Space.x2,
            ),
    )
}
