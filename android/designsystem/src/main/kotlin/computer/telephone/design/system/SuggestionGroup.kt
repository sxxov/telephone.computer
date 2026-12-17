package computer.telephone.design.system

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
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import computer.telephone.core.client.ReplyOption
import computer.telephone.core.client.TimelineRow

// SuggestionGroup is a message worth replying to with its replies under it (SU-2): one unlabelled group that holds the
// message, then a real reply if the source links one, then two suggestions, the first in full with its own Send and the
// second fading into the group, which opens the reply sheet. Tapping a suggestion's words fills the composer; nothing
// sends by itself. While the suggestions are still arriving, their rows are skeletons at their final size. The group
// keeps two lines whatever the count, so nothing changes height as they arrive (CH-12): with one suggestion, its second
// line opens the reply sheet, where Ask asks for others. The group and its rows are the bubble's steps, not floating
// controls. message is a flagged message's row as the core gives it, with its options (TimelineRow.suggestions) and its
// real reply, and time its time as the timeline formats it.
@Composable
fun SuggestionGroup(
    message: TimelineRow,
    time: String,
    actions: ReplyActions,
    modifier: Modifier = Modifier,
) {
    val suggestions = (message.suggestions as? TimelineRow.Suggestions.Ready)?.options?.map { it.text }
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
            message,
            time,
            place = BodyPlace.Group,
            modifier =
                Modifier
                    .padding(
                        horizontal = Tokens.Layout.bubblePadH - Tokens.Space.x1_5,
                        vertical = Tokens.Layout.bubblePadV - Tokens.Space.x1_5,
                    ).padding(bottom = Tokens.Space.x1),
        )
        message.realReply?.let {
            Quote(it, on = QuoteSurface.Bubble, modifier = Modifier.fillMaxWidth().clip(replyRowShape(last = false)))
        }
        Skeleton(active = suggestions == null) {
            val shown = suggestions ?: listOf(SKELETON_REPLY, SKELETON_REPLY)
            shown.firstOrNull()?.let { SuggestionRow(it, last = false, sends = true, actions = actions) }
            val second = shown.getOrNull(1)
            if (second != null) {
                SuggestionRow(second, last = true, sends = false, actions = actions, modifier = Modifier.fadeDown())
            } else {
                MoreRow(actions.onMore)
            }
        }
    }
}

// What the person can do with suggested replies: fill the composer with one (onInsert), send the first of a group
// (onSend), open the reply sheet (onMore), and shrink the sheet into the reply strip (onCollapse).
class ReplyActions(
    val onInsert: (String) -> Unit = {},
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
            lines = if (sends) 1..Int.MAX_VALUE else 1..SECOND_LINE_LIMIT,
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

// The second line beside a lone suggestion: it opens the reply sheet as the faded suggestion does, and says what the
// sheet offers in its place.
@Composable
private fun MoreRow(onMore: () -> Unit) {
    val colors = TelephoneTheme.colors
    Text(
        stringResource(R.string.ds_ask_for_another_reply),
        style = Tokens.Typography.body,
        color = colors.textSecondary,
        maxLines = SECOND_LINE_LIMIT,
        overflow = TextOverflow.Ellipsis,
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(min = Tokens.Size.hit)
                .clip(replyRowShape(last = true))
                .background(colors.surfaceConversationReply)
                .clickable(role = Role.Button, onClick = onMore)
                .wrapContentHeight(Alignment.CenterVertically)
                .padding(horizontal = Tokens.Space.x3, vertical = Tokens.Space.x2),
    )
}

// The group's second line, the faded suggestion or the line that opens the sheet in its place, stops at two lines, so
// the group's height never depends on the count (CH-12).
private const val SECOND_LINE_LIMIT = 2

// A reply row's corners: tight where it touches another, and concentric with its group at its bottom.
internal fun replyRowShape(last: Boolean): RoundedCornerShape {
    val tight = Tokens.Radius.inlineCardJoined
    val bottom = if (last) Tokens.Radius.inlineCardInner else tight
    return RoundedCornerShape(topStart = tight, topEnd = tight, bottomEnd = bottom, bottomStart = bottom)
}

// What a reply row stands for while it arrives: a typical suggestion's length.
internal const val SKELETON_REPLY = "A suggested reply of a typical length"

@BoardPreviews
@Composable
private fun SuggestionGroupPreview() {
    val actions = ReplyActions(onInsert = {})
    Board(Page.Conversation) {
        Sample("Two suggestions: the first with Send, the second fading into the sheet") {
            SuggestionGroup(
                makeSampleRow("Are we still on for lunch tomorrow?").copy(
                    suggestions =
                        makeSampleSuggestions("Yes! 12:15 at the usual place?", "Can we push it to Friday instead?"),
                ),
                "09:38",
                actions,
                Modifier.padding(horizontal = Tokens.Layout.screenMarginList),
            )
        }
        Sample("A real reply first, in a group") {
            SuggestionGroup(
                makeSampleRow("Can someone pick up the cake?").copy(
                    senderName = "Daniel",
                    suggestions = makeSampleSuggestions("I'll grab candles too", "What time should I be there?"),
                    realReply = makeSampleSummary("I'll get it on the way", fromMe = true),
                ),
                "18:06",
                actions,
                Modifier.padding(horizontal = Tokens.Layout.screenMarginList),
            )
        }
        Sample("Suggestions still arriving") {
            SuggestionGroup(
                makeSampleRow("Did you see the email from the landlord?").copy(
                    suggestions = TimelineRow.Suggestions.Arriving,
                ),
                "20:14",
                actions,
                Modifier.padding(horizontal = Tokens.Layout.screenMarginList),
            )
        }
        Sample("One suggestion: the second line opens the sheet, so the group keeps its two lines") {
            SuggestionGroup(
                makeSampleRow("Which day works for you?").copy(
                    suggestions = makeSampleSuggestions("Saturday morning works for me"),
                ),
                "11:02",
                actions,
                Modifier.padding(horizontal = Tokens.Layout.screenMarginList),
            )
        }
    }
}

// Ready options with these words, as makeSampleOption makes each.
fun makeSampleSuggestions(vararg words: String): TimelineRow.Suggestions =
    TimelineRow.Suggestions.Ready(words.map(::makeSampleOption))

// An option with these words, from two memories of one Space, as the boards, the feature screens' previews and their
// view models' tests draw one: the core counts an option's memories and names its Space, so a sample's are fixed.
fun makeSampleOption(text: String): ReplyOption = ReplyOption(text, memoryCount = 2, spaceName = "Family")
