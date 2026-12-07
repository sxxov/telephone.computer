import Foundation
import UniformTypeIdentifiers

/// Prepares a document: copied as it is, under a name of its own, if the chat takes its type and size.
enum Document {
    static func prepare(_ source: URL, accepting accepts: Accepts, into outputs: Outputs) throws -> Preparation {
        let type = UTType(filenameExtension: source.pathExtension)
        guard let mimeType = accepts.chooseMIMEType(of: type) else {
            return .refused(.notConvertible)
        }
        let bytes = try outputs.measureBytes(source)
        guard bytes <= accepts.maxBytes else {
            return .refused(.tooLarge)
        }
        let file = outputs.makeFile(extension: type?.preferredFilenameExtension ?? "")
        try FileManager.default.copyItem(at: source, to: file)
        return .prepared(
            PreparedFile(
                file: file, mimeType: mimeType, bytes: bytes, width: 0, height: 0, durationMs: 0, waveform: Data(),
                thumbnail: nil))
    }
}
