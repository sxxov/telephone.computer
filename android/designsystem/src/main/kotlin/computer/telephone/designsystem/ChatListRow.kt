package computer.telephone.designsystem

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.painter.Painter
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import computer.telephone.coreclient.MessageStatus

// ChatListRow is one chat in the chat list, as WhatsApp lays it out (CH-1): the avatar, the source's name and the time
// of the last activity, then two lines of the last message's preview, with the person's own ticks before it, and the
// mute and pin marks and the unread count after it. It is always as tall as two preview lines, so a row never changes
// height as its preview does, and its placeholder is the same row with its words and picture still arriving (C146):
// the skeleton row, at its final size. It is named apart from the core's ChatRow, which a screen imports too.
@Composable
fun ChatListRow(
    chat: ChatListItem,
    modifier: Modifier = Modifier,
    placeholder: Boolean = false,
) {
    val colors = TelephoneTheme.colors
    // At the largest text the time and the marks go under the name, so the name and the preview keep the row's width.
    val stacked = largestText()
    Row(
        modifier = modifier.padding(vertical = Tokens.Layout.rowPaddingV).semantics(mergeDescendants = true) {},
        horizontalArrangement = Arrangement.spacedBy(Tokens.Layout.rowLeadingGap),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (placeholder) {
            Box(Modifier.size(AvatarSize.ChatList.dp).background(colors.skeletonInk, CircleShape))
        } else {
            Avatar(chat.title, AvatarSize.ChatList, picture = chat.picture)
        }
        Skeleton(active = placeholder) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(Tokens.Space.x0_5)) {
                if (stacked) {
                    SkeletonText(chat.title, Tokens.Typography.rowTitleStrong, colors.textPrimary, lines = 1..2)
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Time(chat)
                        Spacer(Modifier.weight(1f))
                        Marks(chat, placeholder)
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
                        Time(chat)
                    }
                }
                Row(verticalAlignment = Alignment.Top) {
                    Preview(chat.preview, Modifier.weight(1f))
                    if (!stacked) Marks(chat, placeholder, Modifier.padding(start = Tokens.Space.x2))
                }
            }
        }
    }
}

// The skeleton row the chat list shows for a chat still arriving.
@Composable
fun ChatListRowSkeleton(modifier: Modifier = Modifier) {
    ChatListRow(
        ChatListItem("Aisyah Rahman", "09:41", LastMessage("A preview as long as most of them are")),
        modifier,
        placeholder = true,
    )
}

// What a chat list row shows of a chat. time is the last activity, as the chat list formats it ("09:41",
// "Yesterday").
data class ChatListItem(
    val title: String,
    val time: String,
    val preview: LastMessage,
    val unread: Int = 0,
    val muted: Boolean = false,
    val pinned: Boolean = false,
    val picture: Painter? = null,
)

// The last message, as a row previews it: sender is who sent it in a group, nil in a one-to-one chat and for the
// person's own message; status is the person's own message's, for its ticks.
data class LastMessage(
    val text: String,
    val sender: String? = null,
    val status: MessageStatus? = null,
)

@Composable
private fun Time(chat: ChatListItem) {
    val colors = TelephoneTheme.colors
    SkeletonText(
        chat.time,
        Tokens.Typography.caption,
        if (chat.unread > 0 && !chat.muted) colors.textPrimary else colors.textSecondary,
        lines = 1..1,
    )
}

@Composable
private fun Preview(
    preview: LastMessage,
    modifier: Modifier = Modifier,
) {
    Row(modifier) {
        preview.status?.let { MessageStatusMark(it, MarkSurface.Page) }
        SkeletonText(
            preview.sender?.let { "$it: ${preview.text}" } ?: preview.text,
            Tokens.Typography.supporting,
            TelephoneTheme.colors.textSecondary,
            lines = 2..2,
        )
    }
}

// The mute and pin marks and the unread count. A chat still arriving has none to stand in for.
@Composable
private fun Marks(
    chat: ChatListItem,
    placeholder: Boolean,
    modifier: Modifier = Modifier,
) {
    if (placeholder) return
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
        if (chat.unread > 0) UnreadBadge(chat.unread, muted = chat.muted)
    }
}

@BoardPreviews
@Composable
private fun ChatListRowPreview() {
    Board(Page.Screen) {
        Sample("Unread, from someone; then the person's own, read; muted; pinned") { Rows(states) }
        Sample("The skeleton row: a chat still arriving, at its final size") {
            Rows(null)
        }
        Sample("Sending, and failed") { Rows(sending) }
    }
}

// Rows on the page's raised group, divided as the chat list divides them; null draws two skeleton rows.
@Composable
private fun Rows(chats: List<ChatListItem>?) {
    Column(
        Modifier
            .background(TelephoneTheme.colors.surfacePlain)
            .padding(horizontal = Tokens.Layout.screenMarginList),
    ) {
        val rows = chats ?: listOf(null, null)
        rows.forEachIndexed { index, chat ->
            if (index > 0) HorizontalDivider(color = TelephoneTheme.colors.lineSeparator)
            if (chat == null) ChatListRowSkeleton() else ChatListRow(chat)
        }
    }
}

private val states =
    listOf(
        ChatListItem(
            "Aisyah Rahman",
            "09:41",
            LastMessage("Are we still on for lunch tomorrow? I can book the place near the station"),
            unread = 3,
        ),
        ChatListItem("Wei Jie", "Yesterday", LastMessage("Sent you the slides", status = MessageStatus.READ)),
        ChatListItem(
            "Family",
            "Tuesday",
            LastMessage("Dinner at 7, don't be late", sender = "Mum"),
            unread = 12,
            muted = true,
        ),
        ChatListItem(
            "+60 12-345 6789",
            "08/11/2026",
            LastMessage("Thanks!", status = MessageStatus.DELIVERED),
            pinned = true,
        ),
    )

private val sending =
    listOf(
        ChatListItem("Daniel", "09:40", LastMessage("On my way", status = MessageStatus.PENDING)),
        ChatListItem("Nur Iman", "09:12", LastMessage("See you", status = MessageStatus.FAILED_RETRYABLE)),
    )
