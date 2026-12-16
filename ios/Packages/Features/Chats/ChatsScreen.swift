import CoreClient
import DesignSystem
import SwiftUI

/// ChatsScreen is the list of chats, every network merged: the app's first screen (Route.chats), under the large title
/// "Chats" (CH-14). openLink takes a person with no chat yet to the link screens (Route.link), on the stack that owns
/// the path.
public struct ChatsScreen: View {
    private let core: any CoreAPI
    private let now: Date
    private let openLink: () -> Void

    public init(core: any CoreAPI, openLink: @escaping () -> Void) {
        self.init(core: core, now: .now, openLink: openLink)
    }

    /// now is the moment the rows' times are first said from, which a preview pins.
    init(core: any CoreAPI, now: Date, openLink: @escaping () -> Void) {
        self.core = core
        self.now = now
        self.openLink = openLink
    }

    public var body: some View {
        InboxList(core: core, now: now, openLink: openLink)
            .navigationTitle("Chats")
            .navigationBarTitleDisplayMode(.large)
    }
}

#if DEBUG
    /// Chats with fewer chats than fill the screen, each in a state a row shows, with a time from each of the list's
    /// labels.
    public struct ChatsScreenOneScreen: View {
        public init() {}

        public var body: some View {
            ChatsPreview(rows: InboxRow.makeScreenOfSampleChats(relativeTo: .sampleNow))
        }
    }

    /// Chats with more chats than fill the screen.
    public struct ChatsScreenManyRows: View {
        public init() {}

        public var body: some View {
            ChatsPreview(
                rows: InboxRow.makeScreenOfSampleChats(relativeTo: .sampleNow)
                    + InboxRow.makeOlderSampleChats(relativeTo: .sampleNow))
        }
    }

    /// Chats with no chat, once the core has said so.
    public struct ChatsScreenEmpty: View {
        public init() {}

        public var body: some View {
            ChatsPreview(rows: [])
        }
    }

    /// Chats once its stream failed after giving a screen of chats, which stay.
    public struct ChatsScreenFailedWithRows: View {
        public init() {}

        public var body: some View {
            var core = FakeCoreAPI()
            core.onObserveInbox = { _ in
                AsyncThrowingStream {
                    $0.yield(.snapshot(InboxRow.makeScreenOfSampleChats(relativeTo: .sampleNow)))
                    $0.finish(throwing: CoreAPIError.malformed("core.v1.ObserveInboxResponse"))
                }
            }
            return NavigationStack { ChatsScreen(core: core, now: .sampleNow, openLink: {}) }
        }
    }

    /// Chats once its stream failed before any chat arrived.
    public struct ChatsScreenFailed: View {
        public init() {}

        public var body: some View {
            var core = FakeCoreAPI()
            core.onObserveInbox = { _ in
                AsyncThrowingStream { $0.finish(throwing: CoreAPIError.malformed("core.v1.ObserveInboxResponse")) }
            }
            return NavigationStack { ChatsScreen(core: core, now: .sampleNow, openLink: {}) }
        }
    }

    #Preview("OneScreen") { ChatsScreenOneScreen() }
    #Preview("FailedWithRows") { ChatsScreenFailedWithRows() }
    #Preview("ManyRows") { ChatsScreenManyRows() }
    #Preview("Empty") { ChatsScreenEmpty() }
    #Preview("Failed") { ChatsScreenFailed() }

    /// Chats over the generated fake, holding rows, drawn in a stack as the app draws it, since a row's link outside
    /// one is disabled and the title is the stack's bar.
    private struct ChatsPreview: View {
        let rows: [InboxRow]

        var body: some View {
            var core = FakeCoreAPI()
            core.onObserveInbox = { [rows] _ in AsyncThrowingStream { $0.yield(.snapshot(rows)) } }
            return NavigationStack { ChatsScreen(core: core, now: .sampleNow, openLink: {}) }
        }
    }
#endif
