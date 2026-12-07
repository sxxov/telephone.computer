import Foundation
import UniformTypeIdentifiers

/// The files one preparation writes in the preparer's directory, each under a fresh name. Scratch files are gone when
/// the preparation answers; the files it hands over stay only if it prepared something, so a refusal, a failure or a
/// cancellation leaves nothing behind.
final class Outputs {
    private let directory: URL
    private var kept: [URL] = []
    private var scratch: [URL] = []

    init(directory: URL) {
        self.directory = directory
    }

    /// Names a file the preparation may hand over.
    func makeFile(as type: UTType?) -> URL {
        let file = makeName(as: type)
        kept.append(file)
        return file
    }

    /// Names a file that is removed however the preparation ends.
    func makeScratch(as type: UTType?) -> URL {
        let file = makeName(as: type)
        scratch.append(file)
        return file
    }

    /// Removes the scratch files, and the handed-over ones too unless the preparation prepared a file.
    func finish(keeping: Bool) {
        let removed = keeping ? scratch : scratch + kept
        for file in removed {
            try? FileManager.default.removeItem(at: file)
        }
    }

    private func makeName(as type: UTType?) -> URL {
        let name = UUID().uuidString
        guard let pathExtension = type?.preferredFilenameExtension else {
            return directory.appending(path: name)
        }
        return directory.appending(path: name + "." + pathExtension)
    }
}
