package computer.telephone.design.system

import computer.telephone.core.client.ChatKind
import computer.telephone.core.client.InboxPreview
import computer.telephone.core.client.InboxRow
import computer.telephone.core.client.MessageStatus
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

// A preview of someone's message, or with fromMe, of the person's own; senderName names who sent it in a group.
internal fun makeSamplePreview(
    text: String,
    fromMe: Boolean = false,
    status: MessageStatus = MessageStatus.READ,
    senderName: String = "",
): InboxPreview.Message = InboxPreview.Message(makeSampleSummary(text, senderName, fromMe), status)
