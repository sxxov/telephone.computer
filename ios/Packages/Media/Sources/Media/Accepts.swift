import UniformTypeIdentifiers

/// What a chat accepts of one kind of attachment, as the network states it. It stands in until the core's
/// `ChatCapabilities` carries each kind's accepts; the attach point then passes the generated value instead. Every
/// field comes from the caller, since a limit or type list written here would guess at a network.
public struct Accepts: Hashable, Sendable {
    /// The MIME types the chat takes, each exact (`audio/ogg; codecs=opus`) or a wildcard (`image/*`, `*/*`).
    public var mimeTypes: Set<String>
    /// The largest file the chat takes.
    public var maxBytes: Int64
    /// The widest frame the chat takes, in pixels.
    public var maxWidth: Int
    /// The tallest frame the chat takes, in pixels.
    public var maxHeight: Int
    /// The longest video or recording the chat takes.
    public var maxDurationMs: Int64

    public init(mimeTypes: Set<String>, maxBytes: Int64, maxWidth: Int, maxHeight: Int, maxDurationMs: Int64) {
        self.mimeTypes = mimeTypes
        self.maxBytes = maxBytes
        self.maxWidth = maxWidth
        self.maxHeight = maxHeight
        self.maxDurationMs = maxDurationMs
    }

    /// Whether the chat takes a file of this MIME type, exactly or by a wildcard over its type or subtype.
    func admits(_ mimeType: String) -> Bool {
        if mimeTypes.contains(mimeType) || mimeTypes.contains("*/*") {
            return true
        }
        let essence = mimeType.split(separator: ";").first.map(String.init) ?? mimeType
        let type = essence.split(separator: "/").first.map(String.init) ?? essence
        return mimeTypes.contains(essence) || mimeTypes.contains(type + "/*")
    }

    /// The first MIME type of a file type, its own before its supertypes', that the chat takes. One file goes by
    /// several names (an m4a is `audio/x-m4a` and, as MPEG-4 audio, `audio/mp4`), and a chat may list any one of them.
    /// A file of no known type goes as plain bytes.
    func chooseMIMEType(of type: UTType?) -> String? {
        guard let type else {
            return admits("application/octet-stream") ? "application/octet-stream" : nil
        }
        let supertypes = type.supertypes.sorted { $0.identifier < $1.identifier }
        let names = ([type] + supertypes).flatMap { $0.tags[.mimeType] ?? [] }
        return (names.isEmpty ? ["application/octet-stream"] : names).first(where: admits)
    }

    /// The scale, at most 1, that brings a frame of this size within the chat's bounds.
    func measureScale(width: Double, height: Double) -> Double {
        min(1, Double(maxWidth) / width, Double(maxHeight) / height)
    }
}
