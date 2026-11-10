package computer.telephone.designsystem

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import computer.telephone.coreclient.TimelineRow

// ReplySheet takes over from a suggestion group, with the composer still under it (SU-3): the message, any real reply,
// three options each with the line that says where it came from, and the Ask field, which asks for options of the
// person's own. A tap on its grabber, or the conversation's drag, shrinks it into the reply strip (actions.onCollapse);
// a tap on an option fills the composer (actions.onInsert). Its panel is the bubble step, its options the reply step,
// as the group's are. While the options are still arriving (null), their rows are skeletons at their final size. ask
// is the Ask field's words.
@Composable
fun ReplySheet(
    target: ReplyTarget,
    options: List<ReplyOption>?,
    ask: TextFieldState,
    actions: ReplyActions,
    modifier: Modifier = Modifier,
) {
    val colors = TelephoneTheme.colors
    Column(
        modifier =
            modifier
                .background(
                    colors.surfaceConversationBubble,
                    RoundedCornerShape(topStart = Tokens.Radius.sheet, topEnd = Tokens.Radius.sheet),
                ).padding(start = Tokens.Space.x1_5, end = Tokens.Space.x1_5, bottom = Tokens.Space.x3),
        verticalArrangement = Arrangement.spacedBy(Tokens.Space.x0_5),
    ) {
        Grabber(actions.onCollapse)
        MessageBody(
            target.message,
            target.time,
            fills = true,
            modifier =
                Modifier.padding(
                    start = Tokens.Layout.bubblePadH - Tokens.Space.x1_5,
                    end = Tokens.Layout.bubblePadH - Tokens.Space.x1_5,
                    bottom = Tokens.Layout.bubblePadV,
                ),
        )
        target.realReply?.let { Quote(it, on = QuoteSurface.Bubble, modifier = Modifier.fillMaxWidth()) }
        Skeleton(active = options == null) {
            val rows = options ?: List(Tokens.Count.skeletonOptions) { ReplyOption(SKELETON_REPLY, SKELETON_SOURCE) }
            rows.forEachIndexed { index, option -> OptionRow(option, last = index == rows.lastIndex, actions) }
        }
        TextField(
            state = ask,
            modifier =
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = Tokens.Size.hit)
                    .padding(top = Tokens.Space.x2),
            textStyle = Tokens.Typography.body,
            placeholder = { Text(stringResource(R.string.ds_ask), style = Tokens.Typography.body) },
            lineLimits = TextFieldLineLimits.SingleLine,
            shape = CircleShape,
            colors = quietFieldColors(colors.surfaceConversationReply),
        )
    }
}

// One suggested reply, and where it came from ("From 2 memories · Family").
data class ReplyOption(
    val text: String,
    val source: String,
)

// The sheet's own grabber, which shrinks it into the strip on a tap.
@Composable
private fun Grabber(onCollapse: () -> Unit) {
    Box(
        Modifier
            .fillMaxWidth()
            .height(Tokens.Size.hit / 2)
            .clickable(
                onClickLabel = stringResource(R.string.ds_show_fewer),
                role = Role.Button,
                onClick = onCollapse,
            ),
        contentAlignment = Alignment.Center,
    ) {
        Box(
            Modifier
                .size(width = Tokens.Space.x8, height = Tokens.Space.x1)
                .background(TelephoneTheme.colors.textTertiary, CircleShape),
        )
    }
}

// One option. Inside an active Skeleton it stands for one still arriving: its words a bar, its mark out of sight.
@Composable
private fun OptionRow(
    option: ReplyOption,
    last: Boolean,
    actions: ReplyActions,
) {
    val colors = TelephoneTheme.colors
    val placeholder = skeletonActive()
    val em =
        with(LocalDensity.current) {
            Tokens.Typography.caption.fontSize
                .toDp()
        }
    Column(
        Modifier
            .fillMaxWidth()
            .clip(replyRowShape(last))
            .background(colors.surfaceConversationReply)
            .clickable(enabled = !placeholder, role = Role.Button) { actions.onInsert(option.text) }
            .padding(horizontal = Tokens.Space.x3, vertical = Tokens.Space.x2),
        verticalArrangement = Arrangement.spacedBy(Tokens.Space.x0_5),
    ) {
        SkeletonText(option.text, Tokens.Typography.body, colors.textPrimary)
        Row(
            horizontalArrangement = Arrangement.spacedBy(Tokens.Space.x1),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(
                Symbols.autoAwesome,
                contentDescription = null,
                tint = colors.textSecondary,
                modifier = Modifier.size(em).alpha(if (placeholder) 0f else 1f),
            )
            SkeletonText(option.source, Tokens.Typography.caption, colors.textSecondary)
        }
    }
}

// What the sheet shows while its options arrive: Count.skeletonOptions rows, each with a typical source line.
private const val SKELETON_SOURCE = "From 2 memories"

@BoardPreviews
@Composable
private fun ReplySheetPreview() {
    val actions = ReplyActions(onInsert = {})
    Board(Page.Conversation) {
        Sample("Three options, each with where it came from") {
            ReplySheet(
                ReplyTarget(sampleRow("Are we still on for lunch tomorrow?"), "09:38"),
                listOf(
                    ReplyOption("Yes! 12:15 at the usual place?", "From 2 memories · Family"),
                    ReplyOption("Can we push it to Friday instead?", "From 1 memory · Family"),
                    ReplyOption("Yes, I'll book the place near the station", "From 3 memories · Family"),
                ),
                rememberTextFieldState(),
                actions,
            )
        }
        Sample("A real reply, and the options still arriving") {
            ReplySheet(
                ReplyTarget(
                    sampleRow("Can someone pick up the cake?").copy(senderName = "Daniel"),
                    "18:06",
                    realReply = TimelineRow.Quote.Message(sampleSummary("I'll get it on the way", fromMe = true)),
                ),
                options = null,
                rememberTextFieldState("make it shorter"),
                actions,
            )
        }
    }
}
