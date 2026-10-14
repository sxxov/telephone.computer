import Foundation

// The app's local database (src/db/local.ts: drafts, local filters) lives in
// its own Application Support directory instead of expo-sqlite's default
// Documents/SQLite, which device and iCloud backups include. Like the
// connector directory, it is excluded from backup and readable after the first
// unlock, so background work can use it while the phone is locked; the
// database and the -wal and -shm files SQLite creates in it inherit the
// directory's class (C102).
enum LocalDatabaseDirectory {
  static let name = "local-database"
  static let protection = FileProtectionType.completeUntilFirstUserAuthentication

  // Creates the directory in `support` if needed and applies its protection
  // class and backup exclusion. Every step runs on every call, so a directory
  // left in another state is brought to this one before the database opens.
  static func prepare(in support: URL) throws -> URL {
    var directory = support.appendingPathComponent(name, isDirectory: true)
    try FileManager.default.createDirectory(
      at: directory,
      withIntermediateDirectories: true,
      attributes: [.protectionKey: protection]
    )
    try FileManager.default.setAttributes([.protectionKey: protection], ofItemAtPath: directory.path)
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try directory.setResourceValues(values)
    return directory
  }

  // The prepareLocalDatabaseDirectory platform call's answer.
  static func response() throws -> String {
    let support = try FileManager.default.url(
      for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
    let directory = try prepare(in: support)
    let body = try JSONSerialization.data(withJSONObject: ["directory": directory.path])
    return String(decoding: body, as: UTF8.self)
  }
}
