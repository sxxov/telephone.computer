package computer.telephone.design.system

import computer.telephone.core.client.MediaKind
import computer.telephone.core.client.MessageSummary
import computer.telephone.core.client.RowKind

// A message in one line, as the boards' quotes and previews build theirs: of text alone unless a kind is given.
internal fun makeSampleSummary(
    text: String,
    senderName: String = "",
    fromMe: Boolean = false,
    kind: MediaKind = MediaKind.NONE,
    durationMs: Int = 0,
): MessageSummary =
    MessageSummary(
        senderName = senderName,
        fromMe = fromMe,
        text = text,
        mediaKind = kind,
        durationMs = durationMs,
        kind = RowKind.MESSAGE,
    )
