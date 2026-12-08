package computer.telephone.design.system

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.painter.Painter
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.LayoutDirection
import computer.telephone.core.client.ChatKind
import computer.telephone.core.client.InboxPreview
import computer.telephone.core.client.InboxRow
import computer.telephone.core.client.MediaKind
import computer.telephone.core.client.MessageStatus
import java.time.Instant

// ChatListRow is one chat in the chat list, as WhatsApp lays it out (CH-1): the avatar, the source's name and the time
// of the last activity, then two lines of the last message's preview, with the person's own ticks before it, and the
// mute and pin marks and the unread count after it. It is always as tall as two preview lines, so a row never changes
// height as its preview does. It is named apart from the core's ChatRow, which a screen imports too. chat is the chat
// as the core gives it, time its last activity as the chat list formats it ("09:41", "Yesterday"), or null for a chat
// with none, which shows no time, and picture its avatar, which the screen resolves.
@Composable
fun ChatListRow(
    chat: InboxRow,
    time: String?,
    modifier: Modifier = Modifier,
    picture: Painter? = null,
) {
    val colors = TelephoneTheme.colors
    // At the largest text the time and the marks go under the name, so the name and the preview keep the row's width.
    val stacked = largestText()
    Row(
        modifier = modifier.padding(vertical = Tokens.Layout.rowPaddingV).semantics(mergeDescendants = true) {},
        horizontalArrangement = Arrangement.spacedBy(Tokens.Layout.rowLeadingGap),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Avatar(chat.initials, AvatarSize.ChatList, picture = picture)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(Tokens.Space.x0_5)) {
            if (stacked) {
                SkeletonText(chat.title, Tokens.Typography.rowTitleStrong, colors.textPrimary, lines = 1..2)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    time?.let { Time(chat, it) }
                    Spacer(Modifier.weight(1f))
                    Marks(chat)
                }
            } else {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    SkeletonText(
                        chat.title,
                        Tokens.Typography.rowTitleStrong,
                        colors.textPrimary,
                        modifier = Modifier.weight(1f).padding(end = Tokens.Space.x2),
                        lines = 1..1,
                    )
                    time?.let { Time(chat, it) }
                }
            }
            Row(verticalAlignment = Alignment.Top) {
                PreviewLine(chat.preview, Modifier.weight(1f))
                if (!stacked) Marks(chat, Modifier.padding(start = Tokens.Space.x2))
            }
        }
    }
}

// A chat row with a title, its initials and a preview, and nothing else, as the boards build their rows: in no Space's
// order, last active at the epoch, whose time the row does not read.
internal fun makeSampleChat(
    title: String,
    initials: String,
    preview: InboxPreview,
): InboxRow =
    InboxRow(
        key = title,
        title = title,
        kind = ChatKind.DIRECT,
        preview = preview,
        lastActivityAt = Instant.EPOCH,
        initials = initials,
    )

// A preview of someone's message, or with fromMe, of the person's own; senderName names who sent it in a group.
internal fun makeSamplePreview(
    text: String,
    fromMe: Boolean = false,
    status: MessageStatus = MessageStatus.READ,
    senderName: String = "",
): InboxPreview.Message = InboxPreview.Message(makeSampleSummary(text, senderName, fromMe), status)

@Composable
private fun Time(
    chat: InboxRow,
    time: String,
) {
    val colors = TelephoneTheme.colors
    SkeletonText(
        time,
        Tokens.Typography.caption,
        if (chat.unread > 0 && !chat.muted) colors.textPrimary else colors.textSecondary,
        lines = 1..1,
    )
}

// A draft is "Draft:" in the accent, then its text, with no ticks, since nothing was sent. The last message has the
// person's own ticks before it, and in a group who sent it. The ticks sit over the room the line's first run keeps for
// them, so the line's second line wraps to the leading edge, under the ticks.
@Composable
private fun PreviewLine(
    preview: InboxPreview,
    modifier: Modifier = Modifier,
) {
    val colors = TelephoneTheme.colors
    val style = Tokens.Typography.supporting.copy(color = colors.textSecondary)
    Box(modifier) {
        when (preview) {
            is InboxPreview.Message -> {
                SummaryLine(preview.summary, style, preview = true, lines = 2..2)
                if (preview.summary.fromMe) {
                    MessageStatusMark(preview.status, MarkSurface.Page, Modifier.align(Alignment.TopStart))
                }
            }

            is InboxPreview.Draft -> {
                val label = stringResource(R.string.ds_draft)
                val line =
                    buildAnnotatedString {
                        withStyle(SpanStyle(color = colors.accentFill)) { append(label) }
                        append(" ")
                        append(preview.text)
                    }
                SkeletonText(line, style, lines = 2..2)
            }

            InboxPreview.Empty -> {
                SkeletonText(AnnotatedString(""), style, lines = 2..2)
            }
        }
    }
}

// The mute and pin marks, then the unread count, or with none, the dot of a chat marked unread.
@Composable
private fun Marks(
    chat: InboxRow,
    modifier: Modifier = Modifier,
) {
    val colors = TelephoneTheme.colors
    val em =
        with(LocalDensity.current) {
            Tokens.Typography.supporting.fontSize
                .toDp()
        }
    Row(
        modifier,
        horizontalArrangement = Arrangement.spacedBy(Tokens.Space.x1),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (chat.muted) {
            Icon(
                Symbols.notificationsOff,
                stringResource(R.string.ds_muted),
                tint = colors.textSecondary,
                modifier = Modifier.size(em),
            )
        }
        if (chat.pinned) {
            Icon(
                Symbols.keep,
                stringResource(R.string.ds_pinned),
                tint = colors.textSecondary,
                modifier = Modifier.size(em),
            )
        }
        if (chat.unread > 0) {
            UnreadBadge(chat.unread, muted = chat.muted)
        } else if (chat.markedUnread) {
            UnreadBadge(null)
        }
    }
}

@BoardPreviews
@Composable
private fun ChatListRowPreview() {
    Board(Page.Screen) {
        Sample("Unread, from someone; then the person's own, read; muted; pinned") { Rows(states) }
        Sample("Marked unread: a dot on the accent, muted or not; then marked with a count, which the count wins") {
            Rows(marked)
        }
        Sample("Sending, and failed") { Rows(sending) }
        Sample("Media and deleted: a photo in a group, the person's own voice note, a deleted message") { Rows(media) }
        Sample("The person's own in right-to-left words; then a right-to-left layout") {
            Rows(rightToLeft)
            CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) { Rows(inRightToLeft) }
        }
        Sample("A draft, with no ticks; a long one; then a quiet chat's own line") {
            Rows(drafts)
        }
        Sample("A quiet chat, with no message and so no time; then one pinned") { Rows(quiet) }
    }
}

// Rows, each with its time, on the page's raised group, divided as the chat list divides them.
@Composable
private fun Rows(chats: List<Pair<InboxRow, String?>>) {
    Column(
        Modifier
            .background(TelephoneTheme.colors.surfacePlain)
            .padding(horizontal = Tokens.Layout.screenMarginList),
    ) {
        chats.forEachIndexed { index, chat ->
            if (index > 0) HorizontalDivider(color = TelephoneTheme.colors.lineSeparator)
            ChatListRow(chat.first, chat.second)
        }
    }
}

private val states =
    listOf(
        makeSampleChat(
            "Aisyah Rahman",
            "AR",
            makeSamplePreview("Are we still on for lunch tomorrow? I can book the place near the station"),
        ).copy(unread = 3) to "09:41",
        makeSampleChat("Wei Jie", "WJ", makeSamplePreview("Sent you the slides", fromMe = true)) to "Yesterday",
        makeSampleChat("Family", "F", makeSamplePreview("Dinner at 7, don't be late", senderName = "Mum"))
            .copy(kind = ChatKind.GROUP, unread = 12, muted = true) to "Tuesday",
        makeSampleChat("+60 12-345 6789", "", makeSamplePreview("Thanks!", fromMe = true, MessageStatus.DELIVERED))
            .copy(pinned = true) to "08/11/2026",
    )

private val marked =
    listOf(
        makeSampleChat("Aisyah Rahman", "AR", makeSamplePreview("See you at the station"))
            .copy(markedUnread = true) to "09:41",
        makeSampleChat("Family", "F", makeSamplePreview("Dinner at 7, don't be late", senderName = "Mum"))
            .copy(kind = ChatKind.GROUP, markedUnread = true, muted = true) to "Tuesday",
        makeSampleChat("Wei Jie", "WJ", makeSamplePreview("Sent you the slides"))
            .copy(markedUnread = true, unread = 2) to "Yesterday",
    )

private val sending =
    listOf(
        makeSampleChat("Daniel", "D", makeSamplePreview("On my way", fromMe = true, MessageStatus.PENDING)) to "09:40",
        makeSampleChat(
            "Nur Iman",
            "NI",
            makeSamplePreview("See you", fromMe = true, MessageStatus.FAILED_RETRYABLE),
        ) to "09:12",
    )

private val media =
    listOf(
        makeSampleChat(
            "Family",
            "F",
            InboxPreview.Message(makeSampleSummary("", senderName = "Mum", kind = MediaKind.PHOTO), MessageStatus.READ),
        ).copy(kind = ChatKind.GROUP) to "09:30",
        makeSampleChat(
            "Wei Jie",
            "WJ",
            InboxPreview.Message(
                makeSampleSummary("", fromMe = true, kind = MediaKind.VOICE, durationMs = 7_000),
                MessageStatus.DELIVERED,
            ),
        ) to "09:28",
        makeSampleChat(
            "Daniel",
            "D",
            InboxPreview.Message(makeSampleSummary("").copy(deleted = true), MessageStatus.READ),
        ) to "Yesterday",
    )

private val rightToLeft =
    listOf(
        makeSampleChat("Daniel", "D", makeSamplePreview("נתראה מחר בבוקר", fromMe = true)) to "09:20",
        makeSampleChat(
            "Nur Iman",
            "NI",
            makeSamplePreview(
                "هل ما زلنا على موعد الغداء غدًا؟ يمكنني حجز المكان القريب من المحطة",
                fromMe = true,
                MessageStatus.DELIVERED,
            ),
        ) to "09:12",
    )

private val inRightToLeft =
    listOf(makeSampleChat("Wei Jie", "WJ", makeSamplePreview("Sent you the slides", fromMe = true)) to "Yesterday")

private val drafts =
    listOf(
        makeSampleChat("Aisyah Rahman", "AR", InboxPreview.Draft("See you at the station")) to "09:44",
        makeSampleChat(
            "Family",
            "F",
            InboxPreview.Draft("Dinner at 7 on Saturday, and please bring the folding chairs from the garage"),
        ).copy(kind = ChatKind.GROUP, unread = 2) to "09:41",
        makeSampleChat("Book club", "BC", InboxPreview.Empty).copy(kind = ChatKind.GROUP) to "09:40",
    )

// A chat with no activity, as the core sends one: no message and no last activity, so the list formats no time.
private val quiet =
    listOf(
        makeSampleChat("Aisyah Rahman", "AR", InboxPreview.Empty).copy(lastActivityAt = null) to null,
        makeSampleChat("Book club", "BC", InboxPreview.Empty)
            .copy(kind = ChatKind.GROUP, pinned = true, lastActivityAt = null) to null,
    )
