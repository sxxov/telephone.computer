package computer.telephone.designsystem

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import computer.telephone.coreclient.MessageStatus

// Bubble is one message in the timeline, as WhatsApp draws it (C150): an incoming one on the bubble step, lighter than
// the canvas (R-1), the person's own on the accent's mine role with its own ink (C135). run is its place in a run of
// one sender's messages, which the timeline works out (BubbleRun.of). Its corners are round, and tight
// (Radius.bubbleJoined) on the sender's side where it touches the bubble above or below; the top one of a run's first
// is the run's tail. Inside: the sender's name in a group, on a run's first bubble alone; the quote of a reply; the
// words; and at the bottom end the time, the person's own status mark and the memory mark, on the words' last line when
// they fit there. Its reactions sit under it; a failed send's mark, which retries, beside it. It sets the room above
// itself, more before a run than inside one, so the timeline adds none, and its height comes from its content alone.
// No shadow (R-9). onMemories shows a marked message's memories, and onRetry sends a failed one again.
@Composable
fun Bubble(
    message: Message,
    modifier: Modifier = Modifier,
    run: BubbleRun = BubbleRun.Alone,
    onMemories: () -> Unit = {},
    onRetry: (() -> Unit)? = null,
) {
    val colors = TelephoneTheme.colors
    val mine = message.mine
    val failed = message.status == MessageStatus.FAILED_RETRYABLE || message.status == MessageStatus.FAILED_PERMANENT
    Row(
        modifier =
            modifier
                .fillMaxWidth()
                .padding(top = if (run.startsRun) Tokens.Layout.bubbleBetweenRuns else Tokens.Layout.bubbleRunGap)
                .padding(
                    start = if (mine) Tokens.Layout.bubbleFarSide else Tokens.Space.x0,
                    end = if (mine) Tokens.Space.x0 else Tokens.Layout.bubbleFarSide,
                ),
        horizontalArrangement = if (mine) Arrangement.End else Arrangement.Start,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (mine && failed) {
            Retry(retryable = message.status == MessageStatus.FAILED_RETRYABLE, onRetry = onRetry)
        }
        Column(
            modifier = Modifier.weight(1f, fill = false),
            horizontalAlignment = if (mine) Alignment.End else Alignment.Start,
            verticalArrangement = Arrangement.spacedBy(Tokens.Space.x0_5),
        ) {
            MessageBody(
                message = if (run.startsRun) message else message.copy(sender = null),
                onMemories = onMemories,
                modifier =
                    Modifier
                        .background(if (mine) colors.accentMine else colors.surfaceConversationBubble, run.shape(mine))
                        .padding(horizontal = Tokens.Layout.bubblePadH, vertical = Tokens.Layout.bubblePadV),
            )
            if (message.reactions.isNotEmpty()) {
                Reactions(message.reactions, Modifier.padding(horizontal = Tokens.Layout.bubblePadH))
            }
        }
    }
}

// Message is what a message shows in its bubble, a suggestion group or the reply sheet. time is its time as the
// timeline formats it ("09:41"); status is the person's own message's, for its ticks; sender is shown above the words,
// as in a group.
data class Message(
    val text: String,
    val time: String,
    val mine: Boolean = false,
    val status: MessageStatus? = null,
    val sender: String? = null,
    val quote: QuoteContent? = null,
    val reactions: List<Reaction> = emptyList(),
    val edited: Boolean = false,
    val deleted: Boolean = false,
    val memory: MemoryMark = MemoryMark.None,
)

// Where a bubble is in a run of one sender's messages.
enum class BubbleRun {
    Alone,
    First,
    Middle,
    Last,
    ;

    internal val startsRun get() = this == Alone || this == First
    internal val endsRun get() = this == Alone || this == Last

    companion object {
        // The place of a bubble that joins the one above it, the one below, both or neither: the timeline decides
        // which join, from their senders and times.
        fun of(
            joinsAbove: Boolean,
            joinsBelow: Boolean,
        ): BubbleRun =
            when {
                joinsAbove && joinsBelow -> Middle
                joinsAbove -> Last
                joinsBelow -> First
                else -> Alone
            }
    }

    // The bubble's corners: round, and tight on the sender's side at the top (the run's tail, or the bubble above)
    // and at the bottom while another of the run follows.
    internal fun shape(mine: Boolean): RoundedCornerShape {
        val round = Tokens.Radius.bubble
        val tight = Tokens.Radius.bubbleJoined
        val bottom = if (endsRun) round else tight
        return if (mine) {
            RoundedCornerShape(topStart = round, topEnd = tight, bottomEnd = bottom, bottomStart = round)
        } else {
            RoundedCornerShape(topStart = tight, topEnd = round, bottomEnd = round, bottomStart = bottom)
        }
    }
}

// One emoji people reacted with (CH-6), and how many did.
data class Reaction(
    val emoji: String,
    val count: Int = 1,
)

// A message's memory mark (ME-4).
enum class MemoryMark {
    // The chat is in no Space: no mark, and no room for one.
    None,

    // The chat is in a Space and the message's memories are still being read: room for the mark, so it changes no line
    // when it arrives.
    Pending,

    // The message has memories: the mark, which shows them.
    Marked,
}

// A failed send's mark, beside the bubble as WhatsApp sets it: a retryable one sends again on a tap.
@Composable
private fun Retry(
    retryable: Boolean,
    onRetry: (() -> Unit)?,
) {
    val label = stringResource(if (retryable) R.string.ds_retry else R.string.ds_status_not_sent)
    IconButton(onClick = { onRetry?.invoke() }, enabled = retryable && onRetry != null) {
        Icon(Symbols.error, contentDescription = label, tint = TelephoneTheme.colors.statusFailure)
    }
}

// A message's reactions under its bubble (CH-6): up to three of the emoji used and, past one reaction, how many.
@Composable
private fun Reactions(
    reactions: List<Reaction>,
    modifier: Modifier = Modifier,
) {
    val colors = TelephoneTheme.colors
    val total = reactions.sumOf { it.count }
    Row(
        modifier =
            modifier
                .background(colors.surfaceConversationReply, CircleShape)
                .padding(horizontal = Tokens.Space.x1_5, vertical = Tokens.Space.x0_5)
                .semantics(mergeDescendants = true) {},
        horizontalArrangement = Arrangement.spacedBy(Tokens.Space.x0_5),
    ) {
        reactions.take(MOST_REACTIONS).forEach { Text(it.emoji, style = Tokens.Typography.caption) }
        if (total > 1) {
            Text(formatCount(total), style = Tokens.Typography.caption, color = colors.textSecondary)
        }
    }
}

// How many reactions a bubble shows.
private const val MOST_REACTIONS = 3

@BoardPreviews
@Composable
private fun BubblePreview() {
    Board(Page.Conversation) {
        Sample("A run from someone, then the person's own: sending, sent, delivered, read") { RunSample() }
        Sample("The time beside the last line when it fits, under it when not; as wide as the longest line") {
            LayoutSample()
        }
        Sample("One message at each status, the same width at every one") { StatusSample() }
        Sample("In a group: the name on a run's first only, a quote, reactions, edited") { GroupSample() }
        Sample("Memories: marked, and room kept while they are read") {
            Column(Modifier.padding(horizontal = Tokens.Layout.screenMarginList)) {
                Bubble(Message("The meeting moved to Thursday at 3", "11:20", memory = MemoryMark.Marked))
                Bubble(
                    Message("Noted", "11:21", mine = true, status = MessageStatus.READ, memory = MemoryMark.Pending),
                )
            }
        }
        Sample("Deleted, and failed") {
            Column(Modifier.padding(horizontal = Tokens.Layout.screenMarginList)) {
                Bubble(Message("", "12:00", deleted = true))
                Bubble(Message("", "12:01", mine = true, status = MessageStatus.READ, deleted = true))
                Bubble(
                    Message("See you there", "12:02", mine = true, status = MessageStatus.FAILED_RETRYABLE),
                    onRetry = {},
                )
            }
        }
    }
}

@Composable
private fun RunSample() {
    Column(Modifier.padding(horizontal = Tokens.Layout.screenMarginList)) {
        Bubble(Message("Are we still on for lunch?", "09:38"), run = BubbleRun.First)
        Bubble(Message("I can book the place near the station, they open at noon", "09:38"), run = BubbleRun.Last)
        Bubble(Message("Yes!", "09:40", mine = true, status = MessageStatus.READ), run = BubbleRun.First)
        Bubble(Message("Book it", "09:40", mine = true, status = MessageStatus.DELIVERED), run = BubbleRun.Middle)
        Bubble(
            Message("I'll be there at 12:15", "09:41", mine = true, status = MessageStatus.SENT),
            run = BubbleRun.Middle,
        )
        Bubble(Message("Bringing the book", "09:41", mine = true, status = MessageStatus.PENDING), run = BubbleRun.Last)
    }
}

@Composable
private fun LayoutSample() {
    Column(Modifier.padding(horizontal = Tokens.Layout.screenMarginList)) {
        Bubble(Message("Ok", "10:02"))
        Bubble(Message("The table is booked for twelve, by the window, under my name", "10:03"))
        Bubble(Message("We're on the second floor, take the lift on the left of the stairs", "10:04"))
        Bubble(
            Message(
                "Short line,\nand a second",
                "10:05",
                mine = true,
                status = MessageStatus.READ,
            ),
        )
    }
}

@Composable
private fun StatusSample() {
    Column(Modifier.padding(horizontal = Tokens.Layout.screenMarginList)) {
        listOf(
            MessageStatus.PENDING,
            MessageStatus.SENT,
            MessageStatus.DELIVERED,
            MessageStatus.READ,
            MessageStatus.FAILED_RETRYABLE,
        ).forEach { Bubble(Message("On my way", "09:41", mine = true, status = it), onRetry = {}) }
    }
}

@Composable
private fun GroupSample() {
    Column(Modifier.padding(horizontal = Tokens.Layout.screenMarginList)) {
        Bubble(Message("Dinner at 7", "18:02", sender = "Mum"), run = BubbleRun.First)
        Bubble(
            Message(
                "Don't be late",
                "18:02",
                sender = "Mum",
                reactions = listOf(Reaction("👍", count = 3), Reaction("❤️")),
            ),
            run = BubbleRun.Last,
        )
        Bubble(
            Message(
                "On it",
                "18:05",
                mine = true,
                status = MessageStatus.READ,
                quote = QuoteContent("Mum", "Dinner at 7, don't be late"),
                edited = true,
            ),
        )
        Bubble(
            Message(
                "Can someone pick up the cake? 🎂",
                "18:06",
                sender = "Daniel",
                quote = QuoteContent("You", "On it"),
            ),
        )
    }
}
