package computer.telephone.designsystem

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import computer.telephone.coreclient.TimelineRow

// SuggestionGroup is a message worth replying to with its replies under it (SU-2): one unlabelled group that holds the
// message, then a real reply if the source links one, then two suggestions, the first in full with its own Send and the
// second fading into the group, which opens the reply sheet. Tapping a suggestion's words fills the composer; nothing
// sends by itself. While the suggestions are still arriving (null), their rows are skeletons at their final size. The
// group and its rows are the bubble's steps, not floating controls.
@Composable
fun SuggestionGroup(
    target: ReplyTarget,
    suggestions: List<String>?,
    actions: ReplyActions,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier =
            modifier
                .padding(top = Tokens.Layout.bubbleBetweenRuns, end = Tokens.Layout.bubbleFarSide)
                .background(
                    TelephoneTheme.colors.surfaceConversationBubble,
                    RoundedCornerShape(Tokens.Radius.inlineCard),
                ).padding(Tokens.Space.x1_5),
        verticalArrangement = Arrangement.spacedBy(Tokens.Space.x0_5),
    ) {
        MessageBody(
            target.message,
            target.time,
            place = BodyPlace.Group,
            modifier =
                Modifier
                    .padding(
                        horizontal = Tokens.Layout.bubblePadH - Tokens.Space.x1_5,
                        vertical = Tokens.Layout.bubblePadV - Tokens.Space.x1_5,
                    ).padding(bottom = Tokens.Space.x1),
        )
        target.realReply?.let {
            Quote(it, on = QuoteSurface.Bubble, modifier = Modifier.fillMaxWidth().clip(replyRowShape(last = false)))
        }
        Skeleton(active = suggestions == null) {
            val shown = suggestions ?: listOf(SKELETON_REPLY, SKELETON_REPLY)
            shown.firstOrNull()?.let { SuggestionRow(it, last = shown.size < 2, sends = true, actions = actions) }
            shown.getOrNull(1)?.let {
                SuggestionRow(it, last = true, sends = false, actions = actions, modifier = Modifier.fadeDown())
            }
        }
    }
}

// What a person is replying to: the message as the core gives it, and its time as the timeline formats it; and the real
// reply the source links to it, if any, drawn as a quote.
data class ReplyTarget(
    val message: TimelineRow,
    val time: String,
    val realReply: TimelineRow.Quote.Message? = null,
)

// What the person can do with suggested replies: fill the composer with one (onInsert), send the first of a group
// (onSend), open the reply sheet (onMore), and shrink the sheet into the reply strip (onCollapse).
class ReplyActions(
    val onInsert: (String) -> Unit,
    val onSend: (String) -> Unit = {},
    val onMore: () -> Unit = {},
    val onCollapse: () -> Unit = {},
)

// One suggestion: its words fill the composer on a tap, and the first has its own Send; the second opens the reply
// sheet. Inside an active Skeleton it stands for one still arriving: its words a bar, its Send kept out of sight.
@Composable
private fun SuggestionRow(
    words: String,
    last: Boolean,
    sends: Boolean,
    actions: ReplyActions,
    modifier: Modifier = Modifier,
) {
    val colors = TelephoneTheme.colors
    val placeholder = skeletonActive()
    Row(
        modifier =
            modifier
                .fillMaxWidth()
                .heightIn(min = Tokens.Size.hit)
                .clip(replyRowShape(last))
                .background(colors.surfaceConversationReply)
                .clickable(enabled = !placeholder, role = Role.Button) {
                    if (sends) actions.onInsert(words) else actions.onMore()
                }.padding(start = Tokens.Space.x3, end = if (sends) Tokens.Space.x0 else Tokens.Space.x3),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.Space.x2),
    ) {
        SkeletonText(
            words,
            Tokens.Typography.body,
            colors.textPrimary,
            modifier = Modifier.weight(1f).padding(vertical = Tokens.Space.x2),
            lines = if (sends) 1..Int.MAX_VALUE else 1..2,
        )
        if (sends) {
            IconButton(
                onClick = { actions.onSend(words) },
                enabled = !placeholder,
                modifier = Modifier.alpha(if (placeholder) 0f else 1f),
            ) {
                Box(
                    Modifier
                        .size(standaloneIcon())
                        .background(colors.accentFill, CircleShape)
                        .padding(Tokens.Space.x1),
                ) {
                    Icon(
                        Symbols.arrowUpward,
                        contentDescription = stringResource(R.string.ds_send),
                        tint = colors.textOnAccent,
                        modifier = Modifier.fillMaxSize(),
                    )
                }
            }
        }
    }
}

// A reply row's corners: tight where it touches another, and concentric with its group at its bottom.
internal fun replyRowShape(last: Boolean): RoundedCornerShape {
    val tight = Tokens.Radius.inlineCardJoined
    val bottom = if (last) Tokens.Radius.inlineCardInner else tight
    return RoundedCornerShape(topStart = tight, topEnd = tight, bottomEnd = bottom, bottomStart = bottom)
}

// What a reply row stands for while it arrives: a typical suggestion's length.
internal const val SKELETON_REPLY = "A suggested reply of a typical length"

// The second suggestion fades into the group from its top to its bottom.
private fun Modifier.fadeDown() =
    graphicsLayer(compositingStrategy = CompositingStrategy.Offscreen).drawWithContent {
        drawContent()
        drawRect(Brush.verticalGradient(listOf(Color.Black, Color.Transparent)), blendMode = BlendMode.DstIn)
    }

@BoardPreviews
@Composable
private fun SuggestionGroupPreview() {
    val actions = ReplyActions(onInsert = {})
    Board(Page.Conversation) {
        Sample("Two suggestions: the first with Send, the second fading into the sheet") {
            SuggestionGroup(
                ReplyTarget(sampleRow("Are we still on for lunch tomorrow?"), "09:38"),
                listOf("Yes! 12:15 at the usual place?", "Can we push it to Friday instead?"),
                actions,
                Modifier.padding(horizontal = Tokens.Layout.screenMarginList),
            )
        }
        Sample("A real reply first, in a group") {
            SuggestionGroup(
                ReplyTarget(
                    sampleRow("Can someone pick up the cake?").copy(senderName = "Daniel"),
                    "18:06",
                    realReply = TimelineRow.Quote.Message(sampleSummary("I'll get it on the way", fromMe = true)),
                ),
                listOf("I'll grab candles too", "What time should I be there?"),
                actions,
                Modifier.padding(horizontal = Tokens.Layout.screenMarginList),
            )
        }
        Sample("Suggestions still arriving") {
            SuggestionGroup(
                ReplyTarget(sampleRow("Did you see the email from the landlord?"), "20:14"),
                suggestions = null,
                actions,
                Modifier.padding(horizontal = Tokens.Layout.screenMarginList),
            )
        }
    }
}
