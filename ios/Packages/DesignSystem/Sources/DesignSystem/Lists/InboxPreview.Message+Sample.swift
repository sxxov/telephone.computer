import CoreClient

extension InboxPreview.Message {
    /// A last message of text, as the boards and the chat list's previews build theirs.
    public nonisolated static func makeSample(
        _ text: String, fromMe: Bool = false, status: MessageStatus = .read, senderName: String = ""
    ) -> InboxPreview.Message {
        InboxPreview.Message(summary: .makeSample(text, senderName: senderName, fromMe: fromMe), status: status)
    }
}
