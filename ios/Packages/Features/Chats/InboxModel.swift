import CoreClient
import DesignSystem
import Observation

/// InboxModel holds the inbox as the core streams it: the rows after each update, in the core's order, as many as one
/// page asks for. Its view runs it while it shows, so the core's subscription ends with the view.
@Observable
final class InboxModel {
    private(set) var rows: [InboxRow] = []
    /// Set once the core's first update has arrived, so an empty list is known to be empty rather than not yet filled.
    private(set) var loaded = false
    /// Set once the stream has failed. The rows it gave stay, and the list says it stopped.
    private(set) var failed = false
    private let core: any CoreAPI

    init(core: any CoreAPI) {
        self.core = core
    }

    /// Applies each update as it arrives, until the view goes or the stream ends, and marks a failed stream.
    func observe() async {
        do {
            let request = ObserveInboxRequest(filter: .all, limit: UInt32(Tokens.Count.inboxPage))
            for try await update in core.observeInbox(request) {
                update.apply(to: &rows)
                loaded = true
            }
        } catch {
            failed = true
        }
    }
}
