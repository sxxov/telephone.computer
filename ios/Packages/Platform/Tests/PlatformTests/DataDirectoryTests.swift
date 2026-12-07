import Foundation
import Platform
import Testing

/// The data directory after prepare, made new or found with backups on. Its protection class is not read back: the
/// Simulator implements no Data Protection, so the class is the device proof's.
struct DataDirectoryTests {
    @Test(arguments: [false, true])
    func prepareLeavesTheDirectoryExcludedFromBackup(foundWithBackupsOn: Bool) throws {
        let support = FileManager.default.temporaryDirectory.appending(component: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: support) }
        var directory = support.appending(component: "core", directoryHint: .isDirectory)
        if foundWithBackupsOn {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            var values = URLResourceValues()
            values.isExcludedFromBackup = false
            try directory.setResourceValues(values)
        }

        let prepared = try DataDirectory.prepare(in: support)

        #expect(prepared == directory)
        let values = try prepared.resourceValues(forKeys: [.isDirectoryKey, .isExcludedFromBackupKey])
        #expect(values.isDirectory == true)
        #expect(values.isExcludedFromBackup == true)
    }
}
