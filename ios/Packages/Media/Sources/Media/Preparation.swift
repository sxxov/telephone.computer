import Foundation

/// What became of one pick: a file the chat accepts, or why there is none.
public enum Preparation: Hashable, Sendable {
    /// The file is in the preparer's directory, ready for `SendAttachment`. A caller that does not send it discards it.
    case prepared(PreparedFile)
    /// Nothing was written.
    case refused(Refusal)
}

/// Why a pick cannot be sent to this chat.
public enum Refusal: Hashable, Sendable {
    /// The chat takes no type the platform can turn this into, or it is not the kind it was picked as.
    case notConvertible
    /// Even at the chat's bounds, the file is larger than the chat takes.
    case tooLarge
    /// The video or recording runs longer than the chat takes.
    case tooLong
}

/// A file prepared for a chat, with what the message shows before its bytes arrive.
public struct PreparedFile: Hashable, Sendable {
    /// The file, in the preparer's directory, under a name of its own rather than the user's.
    public let file: URL
    public let mimeType: String
    public let bytes: Int64
    /// The frame as it is shown, after rotation; zero for audio and documents.
    public let width: Int
    public let height: Int
    /// Zero for photos and documents.
    public let durationMs: Int64
    /// A recording's bars, each from 0 (silence) to 255 (its loudest moment); empty for any other kind.
    public let waveform: Data
    /// A JPEG of a photo or a video's first frame, in the preparer's directory; nil for audio and documents.
    public let thumbnail: URL?
}

extension URL {
    func measureBytes() throws -> Int64 {
        Int64(try resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0)
    }
}
