import CoreClient

extension InboxPreview.Message {
    static func makeSample(
        _ text: String, fromMe: Bool = false, status: MessageStatus = .read, senderName: String = ""
    ) -> InboxPreview.Message {
        InboxPreview.Message(summary: .makeSample(text, senderName: senderName, fromMe: fromMe), status: status)
    }
}
