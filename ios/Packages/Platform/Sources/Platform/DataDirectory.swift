import Foundation

/// DataDirectory is where the core keeps core.sqlite and its other files: Application Support/core, the app's own
/// until the Notification Service Extension needs it in the App Group container.
public enum DataDirectory {
    /// prepare makes the directory if it is missing, then sets its protection and its backup exclusion, and returns
    /// it. Both are set on every launch, whatever state the directory was found in. A file the core makes takes the
    /// directory's protection, readable from the first unlock on, so the core runs in the background while the phone
    /// is locked; and no backup or device transfer may carry the core's files off the phone (C102).
    public static func prepare(in support: URL = .applicationSupportDirectory) throws -> URL {
        var directory = support.appending(component: "core", directoryHint: .isDirectory)
        let protection = FileProtectionType.completeUntilFirstUserAuthentication
        let attributes: [FileAttributeKey: Any] = [.protectionKey: protection]
        try FileManager.default.createDirectory(
            at: directory, withIntermediateDirectories: true, attributes: attributes)
        try FileManager.default.setAttributes(attributes, ofItemAtPath: directory.path)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try directory.setResourceValues(values)
        return directory
    }
}
