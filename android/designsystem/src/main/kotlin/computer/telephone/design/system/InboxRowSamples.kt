package computer.telephone.design.system

import computer.telephone.core.client.ChatKind
import computer.telephone.core.client.InboxPreview
import computer.telephone.core.client.InboxRow
import computer.telephone.core.client.MediaKind
import computer.telephone.core.client.MessageStatus
import java.time.Duration
import java.time.Instant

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

// makeScreenOfSampleChats is fewer chats than fill a phone's screen, in the core's order, each in a state a row shows:
// pinned, unread, muted, the person's own, a group's sender, a voice note and marked unread, last active today,
// yesterday, within the week and before it, as seen from now. Public because the chat list's previews build their rows
// from it; iOS's InboxRow.makeScreenOfSampleChats holds the same chats.
fun makeScreenOfSampleChats(now: Instant): List<InboxRow> =
    listOf(
        makeSampleChat("Wei Jie", "WJ", makeSamplePreview("Sent you the slides", true, MessageStatus.DELIVERED))
            .copy(pinned = true, lastActivityAt = moveBack(now, minutes = 16 * 60)),
        makeSampleChat(
            "Aisyah Rahman",
            "AR",
            makeSamplePreview("Are we still on for lunch tomorrow? I can book the place near the station"),
        ).copy(unread = 3, lastActivityAt = moveBack(now, minutes = 3)),
        makeSampleChat("Family", "F", makeSamplePreview("Dinner at 7, don't be late", senderName = "Mum"))
            .copy(kind = ChatKind.GROUP, unread = 12, muted = true, lastActivityAt = moveBack(now, minutes = 96)),
        makeSampleChat("Daniel", "D", makeSamplePreview("On my way", fromMe = true))
            .copy(lastActivityAt = moveBack(now, minutes = 12 * 60 + 27)),
        makeSampleChat(
            "Book club",
            "BC",
            makeSamplePreview("Chapter four for Sunday, everyone", senderName = "Nur Iman"),
        ).copy(kind = ChatKind.GROUP, lastActivityAt = moveBack(now, days = 2)),
        makeSampleChat(
            "Nur Iman",
            "NI",
            InboxPreview.Message(
                makeSampleSummary("", fromMe = true, kind = MediaKind.VOICE, durationMs = 7_000),
                MessageStatus.READ,
            ),
        ).copy(lastActivityAt = moveBack(now, days = 9)),
        makeSampleChat("+60 12-345 6789", "", makeSamplePreview("Thanks!"))
            .copy(markedUnread = true, lastActivityAt = moveBack(now, days = 400)),
    )

// makeOlderSampleChats is chats older than makeScreenOfSampleChats's, a day apart from ten days back, so a list of both
// is longer than a screen.
fun makeOlderSampleChats(now: Instant): List<InboxRow> =
    listOf("Amir", "Bella", "Chen", "Dara", "Elif", "Farah", "Gopal", "Hana", "Imran", "Jia", "Kofi", "Lina")
        .mapIndexed { index, name ->
            makeSampleChat(name, name.take(1), makeSamplePreview("See you then"))
                .copy(lastActivityAt = moveBack(now, days = index + 10L))
        }

// sampleNow is the moment the boards and the screens' previews say their times from: a Thursday morning in UTC, so
// each label a time or a day takes has a day before it, and the images say the same words on any day.
val sampleNow: Instant = Instant.parse("2026-12-17T09:41:00Z")

// moveBack is a moment days and minutes before now, as a sample's time.
internal fun moveBack(
    now: Instant,
    days: Long = 0,
    minutes: Long = 0,
): Instant = now.minus(Duration.ofDays(days)).minus(Duration.ofMinutes(minutes))

// A preview of someone's message, or with fromMe, of the person's own; senderName names who sent it in a group.
internal fun makeSamplePreview(
    text: String,
    fromMe: Boolean = false,
    status: MessageStatus = MessageStatus.READ,
    senderName: String = "",
): InboxPreview.Message = InboxPreview.Message(makeSampleSummary(text, senderName, fromMe), status)
