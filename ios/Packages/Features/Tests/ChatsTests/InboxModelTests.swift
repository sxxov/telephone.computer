import CoreClient
import DesignSystem
import Synchronization
import Testing

@testable import Chats

/// The inbox the model holds, over the core's generated fake: what it asks the core for, and an update applied.
@MainActor struct InboxModelTests {
    private static let aisyah = InboxRow.makeSample("Aisyah", initials: "A", .empty)
    private static let family = InboxRow.makeSample("Family", initials: "F", .empty)

    @Test func itAsksForOnePageOfEveryChatAndAppliesAMoveToTheTop() async {
        let asked = Mutex<[ObserveInboxRequest]>([])
        let (aisyah, family) = (Self.aisyah, Self.family)
        var core = FakeCoreAPI()
        core.onObserveInbox = { request in
            asked.withLock { $0.append(request) }
            return AsyncThrowingStream { stream in
                stream.yield(.snapshot([aisyah, family]))
                stream.yield(.changes(rows: [], [.move(.init(key: family.key, afterKey: ""))]))
                stream.finish()
            }
        }
        let model = InboxModel(core: core)

        await model.observe()

        #expect(asked.withLock { $0 } == [ObserveInboxRequest(filter: .all, limit: UInt32(Tokens.Count.inboxPage))])
        #expect(model.rows == [Self.family, Self.aisyah])
        #expect(!model.failed)
    }

    /// The stream holds its snapshot and its failure before the model takes either, as when the core fails while the
    /// main actor is busy: the model still shows the snapshot's rows, and says the stream stopped.
    @Test func aStreamThatFailsJustAfterItsSnapshotKeepsItsRowsAndSaysSo() async {
        let aisyah = Self.aisyah
        var core = FakeCoreAPI()
        core.onObserveInbox = { _ in
            AsyncThrowingStream { stream in
                stream.yield(.snapshot([aisyah]))
                stream.finish(throwing: CoreAPIError.malformed("core.v1.ObserveInboxResponse"))
            }
        }
        let model = InboxModel(core: core)

        await model.observe()

        #expect(model.rows == [Self.aisyah])
        #expect(model.loaded)
        #expect(model.failed)
    }
}
