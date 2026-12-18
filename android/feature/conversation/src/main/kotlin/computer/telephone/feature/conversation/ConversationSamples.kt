package computer.telephone.feature.conversation

import computer.telephone.core.client.ChatCapabilities
import computer.telephone.core.client.ChatHistory
import computer.telephone.core.client.ChatKind
import computer.telephone.core.client.ChatRow
import computer.telephone.core.client.HistorySync
import computer.telephone.core.client.MessageStatus
import computer.telephone.core.client.RunPosition
import computer.telephone.design.system.makeSampleRow
import java.time.Instant

// The chats and messages the conversation's previews draw.

// A group the account may post in and send files to; with no picker yet, the screen draws no Attach.
internal val sampleChat =
    ChatRow(
        title = "Book club",
        initials = "BC",
        kind = ChatKind.GROUP,
        capabilities = ChatCapabilities(send = true, attach = true),
        history = ChatHistory(sync = HistorySync.DEFAULT),
    )

// A family's group the account may post in, whose chat is taller than its room at every text size.
internal val familyChat = sampleChat.copy(title = "Family", initials = "F")

// The family's chat, all of one earlier day.
internal val familyRows =
    listOf(
        makeSampleMessage(
            "f0",
            "Mum",
            "Who's free for dinner on Saturday?",
            "2025-11-08T18:00:00Z",
        ).copy(opensDay = true),
        makeSampleMessage("f1", "Daniel", "Me!", "2025-11-08T18:02:00Z").copy(run = RunPosition.FIRST),
        makeSampleMessage("f2", "Daniel", "Can I bring Mei?", "2025-11-08T18:04:00Z").copy(run = RunPosition.LAST),
        makeSampleMessage("f3", "Mum", "Of course, the more the merrier", "2025-11-08T18:06:00Z"),
        makeSampleMessage(
            "f4",
            "",
            "I'm in, but I might be a bit late",
            "2025-11-08T18:08:00Z",
        ).copy(run = RunPosition.FIRST),
        makeSampleMessage("f5", "", "Train gets in at seven", "2025-11-08T18:10:00Z").copy(run = RunPosition.LAST),
        makeSampleMessage("f6", "Mum", "That's fine, we'll eat at half past", "2025-11-08T18:12:00Z"),
        makeSampleMessage("f7", "Grace", "I can do the dessert", "2025-11-08T18:14:00Z").copy(run = RunPosition.FIRST),
        makeSampleMessage(
            "f8",
            "Grace",
            "Chocolate cake or the lemon tart?",
            "2025-11-08T18:16:00Z",
        ).copy(run = RunPosition.LAST),
        makeSampleMessage("f9", "Daniel", "Lemon tart, every time", "2025-11-08T18:18:00Z"),
        makeSampleMessage("f10", "", "Chocolate cake!", "2025-11-08T18:20:00Z"),
        makeSampleMessage("f11", "Mum", "Why not both", "2025-11-08T18:22:00Z"),
        makeSampleMessage("f12", "Grace", "Ha, fine. Both it is", "2025-11-08T18:24:00Z"),
        makeSampleMessage(
            "f13",
            "Dad",
            "I'll fire up the grill if the weather holds",
            "2025-11-08T18:26:00Z",
        ).copy(run = RunPosition.FIRST),
        makeSampleMessage("f14", "Dad", "Forecast says sunny", "2025-11-08T18:28:00Z").copy(run = RunPosition.LAST),
        makeSampleMessage("f15", "", "Perfect. Shall I bring drinks then?", "2025-11-08T18:30:00Z"),
        makeSampleMessage(
            "f16",
            "Mum",
            "Yes please, something without alcohol for the kids too",
            "2025-11-08T18:32:00Z",
        ),
        makeSampleMessage("f17", "", "Will do", "2025-11-08T18:34:00Z"),
        makeSampleMessage("f18", "Daniel", "Mei asks if she can bring anything", "2025-11-08T18:36:00Z"),
        makeSampleMessage("f19", "Mum", "Tell her just to bring herself", "2025-11-08T18:38:00Z"),
        makeSampleMessage(
            "f20",
            "Grace",
            "Does anyone have the big folding table? Ours broke at the barbecue",
            "2025-11-08T18:40:00Z",
        ),
        makeSampleMessage("f21", "Dad", "It's in the garage, I'll get it out on Friday", "2025-11-08T18:42:00Z"),
        makeSampleMessage("f22", "Grace", "Thank you!", "2025-11-08T18:44:00Z"),
        makeSampleMessage(
            "f23",
            "Mum",
            "Remember it's Grandma's birthday the week after, so let's plan a card",
            "2025-11-08T18:46:00Z",
        ),
        makeSampleMessage("f24", "", "I can pick one up on my way", "2025-11-08T18:48:00Z"),
        makeSampleMessage("f25", "Daniel", "Let's all sign it on Saturday", "2025-11-08T18:50:00Z"),
        makeSampleMessage("f26", "Mum", "Good idea", "2025-11-08T18:52:00Z"),
    )

internal fun makeSampleMessage(
    key: String,
    sender: String,
    text: String,
    sentAt: String,
    status: MessageStatus = MessageStatus.READ,
) = makeSampleRow(text, fromMe = sender.isEmpty(), status = status, senderName = sender)
    .copy(key = key, sentAt = Instant.parse(sentAt))
