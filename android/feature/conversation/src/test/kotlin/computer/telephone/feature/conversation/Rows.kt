package computer.telephone.feature.conversation

import computer.telephone.core.client.MediaKind
import computer.telephone.core.client.MemoryMark
import computer.telephone.core.client.MessageStatus
import computer.telephone.core.client.MessageSummary
import computer.telephone.core.client.RunPosition
import computer.telephone.core.client.TimelineRow
import java.time.Instant

// A row as the core gives it to this module's tests: someone else's unless mine, alone in its run, its words its key
// unless text says otherwise.
internal fun makeRow(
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
