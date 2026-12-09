import CoreClient

extension MessageSummary {
    /// A message for the boards' quotes and previews.
    nonisolated static func makeSample(
        _ text: String, senderName: String = "", fromMe: Bool = false, kind: MediaKind = .noMediaKind,
        durationMs: UInt32 = 0, deleted: Bool = false
    ) -> MessageSummary {
        MessageSummary(
            senderName: senderName, fromMe: fromMe, text: text, mediaKind: kind, durationMs: durationMs,
            deleted: deleted, kind: .message)
    }
}
