package computer.telephone.design.system

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.constrainHeight
import computer.telephone.core.client.MediaKind
import computer.telephone.core.client.MemoryMark
import computer.telephone.core.client.MessageStatus
import computer.telephone.core.client.MessageSummary
import computer.telephone.core.client.RowKind
import computer.telephone.core.client.RunPosition
import computer.telephone.core.client.TimelineRow
import java.time.Instant

// Bubble is one message in the timeline, as WhatsApp draws it (C150): an incoming one on the bubble step, lighter than
// the canvas (R-1), the person's own on the accent's mine role with its own ink (C135). row is the message as the core
// gives it, and time its time as the timeline formats it ("09:41"). The row's run is its place in a run of one sender's
// messages, which the core decides. Its corners are round, and tight (Radius.bubbleJoined) on the
// sender's side where it touches the bubble above or below; the top one of a run's first is the run's tail. Inside: the
// sender's name in a group, on a run's first bubble alone; the quote of a reply; the words; and at the bottom end the
// time, the person's own status mark and the memory mark, on the words' last line when they fit there. Its reactions
// sit under it; a failed send's mark, which retries, in the far side's room beside it, so a send that fails changes in
// place (CH-4). It sets the room above itself, more before a run than inside one, so the timeline adds none, and its
// height comes from its content alone. No shadow (R-9).
@Composable
fun Bubble(
    row: TimelineRow,
    time: String,
    modifier: Modifier = Modifier,
    actions: BubbleActions = BubbleActions(),
) {
    val colors = TelephoneTheme.colors
    val mine = row.fromMe
    val run = row.run
    BesideFarSide(
        mine = mine,
        modifier =
            modifier.padding(
                top = if (run.startsRun) Tokens.Layout.bubbleBetweenRuns else Tokens.Layout.bubbleRunGap,
            ),
        beside = {
            if (mine && row.status.failed) {
                Retry(retryable = row.status == MessageStatus.FAILED_RETRYABLE, onRetry = actions.onRetry)
            }
        },
    ) {
        Column(
            horizontalAlignment = if (mine) Alignment.End else Alignment.Start,
            verticalArrangement = Arrangement.spacedBy(Tokens.Space.x0_5),
        ) {
            MessageBody(
                row = if (run.startsRun) row else row.copy(senderName = ""),
                time = time,
                onMemories = actions.onMemories,
                modifier =
                    Modifier
                        .background(if (mine) colors.accentMine else colors.surfaceConversationBubble, row.bubbleShape)
                        .padding(horizontal = Tokens.Layout.bubblePadH, vertical = Tokens.Layout.bubblePadV),
            )
            if (row.reactions.isNotEmpty()) {
                Reactions(row.reactions, Modifier.padding(horizontal = Tokens.Layout.bubblePadH))
            }
        }
    }
}

// What a person can do with a bubble: show a marked message's memories (onMemories), and send a failed one again
// (onRetry), which a send that cannot be retried lacks.
class BubbleActions(
    val onMemories: () -> Unit = {},
    val onRetry: (() -> Unit)? = null,
)

private val RunPosition.startsRun get() = this == RunPosition.ALONE || this == RunPosition.FIRST
private val RunPosition.endsRun get() = this == RunPosition.ALONE || this == RunPosition.LAST

// The row's bubble's corners: round, and tight on the sender's side at the top (the run's tail, or the bubble above)
// and at the bottom while another of the run follows.
private val TimelineRow.bubbleShape: RoundedCornerShape
    get() {
        val round = Tokens.Radius.bubble
        val tight = Tokens.Radius.bubbleJoined
        val bottom = if (run.endsRun) round else tight
        return if (fromMe) {
            RoundedCornerShape(topStart = round, topEnd = tight, bottomEnd = bottom, bottomStart = round)
        } else {
            RoundedCornerShape(topStart = tight, topEnd = round, bottomEnd = round, bottomStart = bottom)
        }
    }

// A message row of text with nothing else, as a skeleton stands in for one, as the boards build theirs and as the
// feature modules' previews and tests do: no quote, no reactions and no memory mark, sent at the epoch, whose time the
// bubble does not read, its words its key, alone in its run unless run says otherwise. Public because those modules
// cannot see designsystem's internals; a row that needs another key or time copies it.
fun makeSampleRow(
    text: String,
    fromMe: Boolean = false,
    status: MessageStatus = MessageStatus.READ,
    run: RunPosition = RunPosition.ALONE,
    senderName: String = "",
): TimelineRow =
    TimelineRow(
        key = text,
        senderName = senderName,
        fromMe = fromMe,
        text = text,
        sentAt = Instant.EPOCH,
        status = status,
        quote = TimelineRow.Quote.Empty,
        memory = MemoryMark.NONE,
        run = run,
        summary =
            MessageSummary(
                senderName = senderName,
                fromMe = fromMe,
                text = text,
                mediaKind = MediaKind.NONE,
                kind = RowKind.MESSAGE,
            ),
        kind = RowKind.MESSAGE,
    )

// A row as wide as the timeline with the bubble on its side, offered all of it but the far side (Layout.bubbleFarSide),
// and beside the bubble, in that room, what beside draws, which takes no layout space: the row is the bubble's height,
// and the bubble's width and wrapping are the same with it or without.
@Composable
private fun BesideFarSide(
    mine: Boolean,
    modifier: Modifier = Modifier,
    beside: @Composable () -> Unit,
    bubble: @Composable () -> Unit,
) {
    Layout(
        contents = listOf(bubble, beside),
        modifier = modifier.fillMaxWidth(),
    ) { (bubbles, besides), constraints ->
        val room = (constraints.maxWidth - Tokens.Layout.bubbleFarSide.roundToPx()).coerceAtLeast(0)
        val placed = bubbles.map { it.measure(constraints.copy(minWidth = 0, maxWidth = room, minHeight = 0)) }
        val marks = besides.map { it.measure(Constraints()) }
        val width = placed.maxOfOrNull { it.width } ?: 0
        val height = placed.maxOfOrNull { it.height } ?: 0
        layout(constraints.maxWidth, constraints.constrainHeight(height)) {
            val start = if (mine) constraints.maxWidth - width else 0
            placed.forEach { it.placeRelative(start, 0) }
            marks.forEach { it.placeRelative(if (mine) start - it.width else width, (height - it.height) / 2) }
        }
    }
}

// A failed send's mark, beside the bubble as WhatsApp sets it: the standalone icon in a touch target, which a
// retryable one sends again on a tap.
@Composable
private fun Retry(
    retryable: Boolean,
    onRetry: (() -> Unit)?,
) {
    val label = stringResource(if (retryable) R.string.ds_retry else R.string.ds_status_not_sent)
    IconButton(
        onClick = { onRetry?.invoke() },
        enabled = retryable && onRetry != null,
        modifier = Modifier.size(Tokens.Size.hit),
    ) {
        Icon(
            Symbols.error,
            contentDescription = label,
            tint = TelephoneTheme.colors.statusFailure,
            modifier = Modifier.size(standaloneIcon()),
        )
    }
}

// A message's reactions under its bubble (CH-6): the first emoji used, as many as Count.reactionsShown, and past one
// reaction, how many.
@Composable
private fun Reactions(
    reactions: List<TimelineRow.Reaction>,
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
        reactions.take(Tokens.Count.reactionsShown).forEach { Text(it.emoji, style = Tokens.Typography.caption) }
        if (total > 1) {
            Text(formatCount(total), style = Tokens.Typography.caption, color = colors.textSecondary)
        }
    }
}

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
                Bubble(makeSampleRow("The meeting moved to Thursday at 3").copy(memory = MemoryMark.MARKED), "11:20")
                Bubble(makeSampleRow("Noted", fromMe = true).copy(memory = MemoryMark.PENDING), "11:21")
            }
        }
        Sample("Deleted, and failed") {
            Column(Modifier.padding(horizontal = Tokens.Layout.screenMarginList)) {
                Bubble(makeSampleRow("").copy(deleted = true), "12:00")
                Bubble(makeSampleRow("", fromMe = true).copy(deleted = true), "12:01")
                Bubble(
                    makeSampleRow("See you there", fromMe = true, status = MessageStatus.FAILED_RETRYABLE),
                    "12:02",
                    actions = BubbleActions(onRetry = {}),
                )
            }
        }
    }
}

@Composable
private fun RunSample() {
    Column(Modifier.padding(horizontal = Tokens.Layout.screenMarginList)) {
        Bubble(makeSampleRow("Are we still on for lunch?", run = RunPosition.FIRST), "09:38")
        Bubble(
            makeSampleRow("I can book the place near the station, they open at noon", run = RunPosition.LAST),
            "09:38",
        )
        Bubble(makeSampleRow("Yes!", fromMe = true, run = RunPosition.FIRST), "09:40")
        Bubble(makeSampleRow("Book it", fromMe = true, MessageStatus.DELIVERED, RunPosition.MIDDLE), "09:40")
        Bubble(makeSampleRow("I'll be there at 12:15", fromMe = true, MessageStatus.SENT, RunPosition.MIDDLE), "09:41")
        Bubble(makeSampleRow("Bringing the book", fromMe = true, MessageStatus.PENDING, RunPosition.LAST), "09:41")
    }
}

@Composable
private fun LayoutSample() {
    Column(Modifier.padding(horizontal = Tokens.Layout.screenMarginList)) {
        Bubble(makeSampleRow("Ok"), "10:02")
        Bubble(makeSampleRow("The table is booked for twelve, by the window, under my name"), "10:03")
        Bubble(makeSampleRow("We're on the second floor, take the lift on the left of the stairs"), "10:04")
        Bubble(makeSampleRow("Short line,\nand a second", fromMe = true), "10:05")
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
        ).forEach {
            Bubble(
                makeSampleRow("On my way", fromMe = true, status = it),
                "09:41",
                actions = BubbleActions(onRetry = {}),
            )
        }
    }
}

@Composable
private fun GroupSample() {
    Column(Modifier.padding(horizontal = Tokens.Layout.screenMarginList)) {
        Bubble(makeSampleRow("Dinner at 7").copy(senderName = "Mum", run = RunPosition.FIRST), "18:02")
        Bubble(
            makeSampleRow("Don't be late").copy(
                senderName = "Mum",
                reactions = listOf(TimelineRow.Reaction("👍", count = 3), TimelineRow.Reaction("❤️", count = 1)),
                run = RunPosition.LAST,
            ),
            "18:02",
        )
        Bubble(
            makeSampleRow("On it", fromMe = true).copy(
                quote = TimelineRow.Quote.Message(makeSampleSummary("Dinner at 7, don't be late", senderName = "Mum")),
                edited = true,
            ),
            "18:05",
        )
        Bubble(
            makeSampleRow("Can someone pick up the cake? 🎂").copy(
                senderName = "Daniel",
                quote = TimelineRow.Quote.Message(makeSampleSummary("On it", fromMe = true)),
            ),
            "18:06",
        )
    }
}
