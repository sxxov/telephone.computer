import CoreClient
import Foundation

/// The one way the app turns a pick into a file the chat accepts. It writes only into its own directory inside the data
/// directory, which the data directory's exclusion keeps out of backups. A prepared file the caller does not send is
/// removed through `delete`, and `clear` empties the directory at launch, so a kill between preparing and sending
/// leaves nothing past the next start. Nothing about a file is logged.
public struct Preparer: Sendable {
    /// The preparer's own directory; it writes, reads back and removes nothing outside it.
    private let directory: URL

    /// A preparer whose directory is inside the given data directory.
    public init(dataDirectory: URL) {
        directory = dataDirectory.appending(path: "prepared", directoryHint: .isDirectory)
    }

    /// Prepares a pick as the kind of attachment it is sent as, within what the chat accepts. It runs off the main
    /// actor. A refusal, a throw or a cancellation leaves nothing in the directory.
    @concurrent
    public func prepare(
        _ pick: sending Pick, as kind: AttachmentKind, accepting accepts: Accepts, previewing previews: Previews
    ) async throws -> Preparation {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let outputs = Outputs(directory: directory)
        do {
            let preparation = try await prepare(pick, as: kind, accepting: accepts, previewing: previews, into: outputs)
            if case .prepared = preparation {
                outputs.finish(keeping: true)
            } else {
                outputs.finish(keeping: false)
            }
            return preparation
        } catch {
            outputs.finish(keeping: false)
            throw error
        }
    }

    /// Removes a prepared file the caller will not send, with its thumbnail. `SendAttachment` removes a sent one.
    public func delete(_ prepared: PreparedFile) {
        for file in [prepared.file, prepared.thumbnail].compactMap(\.self) where isInDirectory(file) {
            try? FileManager.default.removeItem(at: file)
        }
    }

    /// Removes every prepared file. The app calls it once at launch, before any attach point can prepare.
    public func clear() throws {
        guard FileManager.default.fileExists(atPath: directory.path(percentEncoded: false)) else {
            return
        }
        try FileManager.default.removeItem(at: directory)
    }

    private func prepare(
        _ pick: Pick, as kind: AttachmentKind, accepting accepts: Accepts, previewing previews: Previews,
        into outputs: Outputs
    ) async throws -> Preparation {
        guard let source = try await pick.stageFile(as: kind, into: outputs) else {
            return .refused(.notConvertible)
        }
        switch kind {
        case .image:
            return try Photo.prepare(source, accepting: accepts, previewing: previews, into: outputs)
        case .video:
            return try await Video.prepare(source, accepting: accepts, previewing: previews, into: outputs)
        case .voice, .audio:
            return try Recording.prepare(
                source, asVoice: kind == .voice, accepting: accepts, previewing: previews, into: outputs)
        case .file:
            return try Document.prepare(source, accepting: accepts, into: outputs)
        }
    }

    private func isInDirectory(_ file: URL) -> Bool {
        file.standardizedFileURL.deletingLastPathComponent() == directory.standardizedFileURL
    }
}
