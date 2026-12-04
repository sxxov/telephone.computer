import CoreClient
import Foundation

extension InboxRow {
    /// A chat row with a title, its initials and a preview, and nothing else, as the skeleton row stands in for one
    /// and as the boards build theirs: last active at the epoch, whose time the row does not read. change sets what
    /// else a board shows.
    static func makeSample(
        _ title: String, initials: String, _ preview: InboxPreview, _ change: (inout InboxRow) -> Void = { _ in }
    ) -> InboxRow {
        var row = InboxRow(
            key: title, title: title, kind: .direct, preview: preview, lastActivityAt: Date(timeIntervalSince1970: 0),
            initials: initials)
        change(&row)
        return row
    }
}
