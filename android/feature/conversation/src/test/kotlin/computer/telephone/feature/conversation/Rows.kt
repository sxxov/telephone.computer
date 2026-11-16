package computer.telephone.feature.conversation

import computer.telephone.coreclient.MediaKind
import computer.telephone.coreclient.MemoryMark
import computer.telephone.coreclient.MessageStatus
import computer.telephone.coreclient.MessageSummary
import computer.telephone.coreclient.RunPosition
import computer.telephone.coreclient.TimelineRow
import java.time.Instant

// A row as the core gives it to this module's tests: someone else's unless mine, alone in its run, its words its key
// unless text says otherwise.
internal fun row(
    key: String,
    mine: Boolean = false,
    status: MessageStatus = MessageStatus.READ,
    text: String = key,
) = TimelineRow(
    key = key,
    fromMe = mine,
    text = text,
    sentAt = Instant.EPOCH,
    status = status,
    quote = TimelineRow.Quote.Empty,
    memory = MemoryMark.NONE,
    run = RunPosition.ALONE,
    summary = MessageSummary(fromMe = mine, text = text, mediaKind = MediaKind.NONE),
)
