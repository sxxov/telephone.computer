import CoreClient
import Foundation
import UniformTypeIdentifiers

/// What the user picked or recorded.
public enum Pick {
    /// A file the app may read: a document from the Files picker, or a recording the app made.
    case file(URL)
    /// An item from the photo picker or a share, whose file the system lends only while it is read.
    case item(NSItemProvider)

    /// The file to read, copied out of an item provider into scratch, since the system removes its own copy once the
    /// handler returns. A file pick is read where it is, and never written.
    func stageFile(as kind: AttachmentKind, into outputs: Outputs) async throws -> URL? {
        switch self {
        case .file(let file):
            return file
        case .item(let provider):
            let wanted = kind.contentType
            guard let type = provider.registeredContentTypes.first(where: { $0.conforms(to: wanted) }) else {
                return nil
            }
            let staged = outputs.makeScratch(extension: type.preferredFilenameExtension ?? "")
            return try await withCheckedThrowingContinuation { continuation in
                _ = provider.loadFileRepresentation(for: type, openInPlace: false) { lent, _, error in
                    guard let lent else {
                        continuation.resume(throwing: error ?? CocoaError(.fileReadUnknown))
                        return
                    }
                    do {
                        try FileManager.default.copyItem(at: lent, to: staged)
                        continuation.resume(returning: staged)
                    } catch {
                        continuation.resume(throwing: error)
                    }
                }
            }
        }
    }
}

extension AttachmentKind {
    /// The broadest type an item of this kind conforms to.
    fileprivate var contentType: UTType {
        switch self {
        case .image: .image
        case .video: .movie
        case .audio, .voice: .audio
        case .file: .item
        }
    }
}
