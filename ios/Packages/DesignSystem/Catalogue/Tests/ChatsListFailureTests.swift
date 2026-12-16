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
        /// How long the list may take to show a change of rows, its motion included.
        private static let limit: Duration = .seconds(10)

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
                await waitFor {
                    findList(in: host.view).flatMap { countRows(in: $0) == rows.count ? $0 : nil }
                })
            try await settle(list)
            let top = list.contentOffset.y

            feed.finish(throwing: CoreAPIError.malformed("core.v1.ObserveInboxResponse"))
            _ = await waitFor { countRows(in: list) == rows.count + 1 ? true : nil }
            try await settle(list)

            #expect(countRows(in: list) == rows.count + 1, "the failure is a row of its own")
            #expect(abs(list.contentOffset.y - top) < 0.5, "the list stayed at its top")
            #expect(list.indexPathsForVisibleItems.map(\.item).min() == 0, "the failure is in view, at the head")
        }

        /// Turns the main run loop until find gives a value or the limit passes.
        private func waitFor<Value>(_ find: () -> Value?) async -> Value? {
            let clock = ContinuousClock()
            let start = clock.now
            while clock.now - start < Self.limit {
                if let value = find() { return value }
                await Task.yield()
                turnRunLoop()
            }
            return find()
        }

        /// Waits until the list's offset and visible rows have held still for half a second, its motion done.
        private func settle(_ list: UICollectionView) async throws {
            var last = (list.contentOffset.y, list.indexPathsForVisibleItems.map(\.item).min())
            var still = 0
            _ = await waitFor { () -> Bool? in
                let now = (list.contentOffset.y, list.indexPathsForVisibleItems.map(\.item).min())
                still = now == last ? still + 1 : 0
                last = now
                return still >= 10 ? true : nil
            }
        }

        /// Lets the main run loop turn for a moment: the run loop turns only outside an async context.
        private func turnRunLoop() {
            RunLoop.main.run(until: .now.addingTimeInterval(0.05))
        }

        /// The rows the list holds: none until its first section arrives.
        private func countRows(in list: UICollectionView) -> Int {
            list.numberOfSections == 0 ? 0 : list.numberOfItems(inSection: 0)
        }

        private func findList(in view: UIView) -> UICollectionView? {
            if let list = view as? UICollectionView { return list }
            return view.subviews.lazy.compactMap { findList(in: $0) }.first
        }
    }
}
