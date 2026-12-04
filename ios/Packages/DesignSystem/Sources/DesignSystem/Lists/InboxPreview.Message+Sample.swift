import CoreClient

extension InboxPreview.Message {
    /// A preview of someone's message, or with fromMe, of the person's own.
    static func makeSample(
        _ text: String, fromMe: Bool = false, status: MessageStatus = .read, senderName: String = ""
    ) -> InboxPreview.Message {
        InboxPreview.Message(summary: .makeSample(text, senderName: senderName, fromMe: fromMe), status: status)
    }
}
