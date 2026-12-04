import CoreClient
import Foundation

extension TimelineRow {
    /// A message row of text with nothing else, as a skeleton stands in for one and as the boards build theirs: no
    /// quote, no reactions and no memory mark, sent at the epoch, whose time the bubble does not read, alone in its run
    /// unless run says otherwise. change sets what else a board shows.
    static func makeSample(
        _ text: String, fromMe: Bool = false, status: MessageStatus = .read, run: RunPosition = .alone,
        _ change: (inout TimelineRow) -> Void = { _ in }
    ) -> TimelineRow {
        var row = TimelineRow(
            key: text, fromMe: fromMe, text: text, sentAt: Date(timeIntervalSince1970: 0), status: status,
            quote: .empty, memory: .noMemoryMark, run: run, summary: .makeSample(text, fromMe: fromMe))
        change(&row)
        return row
    }
}
