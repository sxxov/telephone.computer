import Foundation

extension Date {
    /// The moment the boards and the screens' previews say their times from: a Thursday morning in UTC, so each label a
    /// time or a day takes has a day before it, and the images say the same words on any day.
    public nonisolated static let sampleNow = ISO8601DateFormatter().date(from: "2026-12-17T09:41:00Z")!
}
