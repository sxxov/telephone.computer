package computer.telephone.designsystem

import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.Layout

// ConversationColumn is a conversation under its bar (RFC 6.4): the timeline over the bottom inset, which is the reply
// over the composer. It fills the height it is given. The composer is measured first, at its own height. The reply is
// offered the room the composer leaves, which ReplySheet keeps to, so the composer stays in view whatever the reply
// answers. The timeline takes exactly the rest. All three are measured in one pass, so the timeline shrinks in the same
// frame as the reply grows or the keyboard rises.
@Composable
fun ConversationColumn(
    timeline: @Composable () -> Unit,
    reply: @Composable () -> Unit,
    composer: @Composable () -> Unit,
    modifier: Modifier = Modifier,
) {
    Layout(
        contents = listOf({ Box { timeline() } }, { Box { reply() } }, { Box { composer() } }),
        modifier = modifier,
    ) { (timelineSlot, replySlot, composerSlot), constraints ->
        val free = constraints.copy(minWidth = 0, minHeight = 0)
        val placedComposer = composerSlot.single().measure(free)
        val placedReply =
            replySlot.single().measure(free.copy(maxHeight = (free.maxHeight - placedComposer.height).coerceAtLeast(0)))
        val rest = (constraints.maxHeight - placedComposer.height - placedReply.height).coerceAtLeast(0)
        val placedTimeline = timelineSlot.single().measure(free.copy(minHeight = rest, maxHeight = rest))
        layout(constraints.maxWidth, constraints.maxHeight) {
            placedTimeline.placeRelative(0, 0)
            placedReply.placeRelative(0, rest)
            placedComposer.placeRelative(0, rest + placedReply.height)
        }
    }
}
