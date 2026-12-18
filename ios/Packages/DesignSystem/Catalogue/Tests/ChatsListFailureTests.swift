import Chats
import CoreClient
import DesignSystem
import SwiftUI
import Testing
import UIKit

extension Snapshots {
    /// Where the chat list's failure goes when there are rows: at the head of the list, above them, in view when the
    /// list is at its top. Chats is drawn in the catalogue app's window over a stream the test feeds, as the app draws
    /// it.
    @MainActor
    struct ChatsListFailureTests {
        @Test func aFailureWhileAtTheTopShowsAboveTheRows() async throws {
            let rows = (0..<40).map { index in
                InboxRow.makeSample(String(format: "Chat %02d", index), initials: "C", .empty)
            }
            let (stream, feed) = AsyncThrowingStream<Observed<InboxRow>, any Error>.makeStream()
            var core = FakeCoreAPI()
            core.onObserveInbox = { _ in stream }
            feed.yield(.snapshot(rows))
            let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
            let window = try #require(scenes.first?.keyWindow)
            let host = UIHostingController(rootView: NavigationStack { ChatsScreen(core: core, openLink: {}) })
            host.view.frame = window.bounds
            window.addSubview(host.view)
            defer { host.view.removeFromSuperview() }

            let list = try #require(
                await HostedScreen.waitFor {
                    HostedScreen.findList(in: host.view).flatMap {
                        HostedScreen.countRows(in: $0) == rows.count ? $0 : nil
                    }
                })
            await settle(list)
            let top = list.contentOffset.y

            feed.finish(throwing: CoreAPIError.malformed("core.v1.ObserveInboxResponse"))
            _ = await HostedScreen.waitFor { HostedScreen.countRows(in: list) == rows.count + 1 ? true : nil }
            await settle(list)

            #expect(HostedScreen.countRows(in: list) == rows.count + 1, "the failure is a row of its own")
            #expect(abs(list.contentOffset.y - top) < 0.5, "the list stayed at its top")
            #expect(list.indexPathsForVisibleItems.map(\.item).min() == 0, "the failure is in view, at the head")
        }

        /// Waits until the list's offset and its first row in view have held still, its motion done.
        private func settle(_ list: UICollectionView) async {
            await HostedScreen.waitUntilStill {
                [list.contentOffset.y, CGFloat(list.indexPathsForVisibleItems.map(\.item).min() ?? -1)]
            }
        }
    }
}
