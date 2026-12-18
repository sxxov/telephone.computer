import Conversation
import CoreClient
import DesignSystem
import SwiftUI
import Testing
import UIKit

extension Snapshots {
    /// Where the conversation's rows end above its foot: a failure once there are rows takes room of its own there,
    /// below the newest row, and the read-only line leaves the timeline's bottom edge where the composer does. The
    /// screen is drawn in the catalogue app's window over streams the test feeds, as the app draws it.
    @MainActor
    struct ConversationFootTests {
        @Test func aFailureWithRowsTakesRoomBelowTheNewestRow() async throws {
            for variant in Variant.all {
                let rows = (0..<40).map { TimelineRow.makeSample("Message \($0)", fromMe: $0.isMultiple(of: 3)) }
                let (stream, feed) = AsyncThrowingStream<Observed<TimelineRow>, any Error>.makeStream()
                let chat = Self.makeChat(send: true)
                var core = FakeCoreAPI()
                core.onObserveChat = { _ in AsyncThrowingStream { $0.yield(.snapshot([chat])) } }
                core.onObserveTimeline = { _ in stream }
                feed.yield(.snapshot(rows))
                let host = try show(ConversationScreen(core: core, chatKey: "family"), in: variant)
                defer { host.view.window?.rootViewController = nil }
                let window = try #require(host.view.window)

                let list = try #require(
                    await HostedScreen.waitFor {
                        HostedScreen.findList(in: host.view).flatMap {
                            HostedScreen.countRows(in: $0) == rows.count ? $0 : nil
                        }
                    },
                    "\(variant.name)")
                try #require(
                    await HostedScreen.waitFor {
                        measureEdge(of: list) < window.bounds.maxY - window.safeAreaInsets.bottom - 1 ? true : nil
                    } != nil)
                await settle(list)
                let before = measureEdge(of: list)

                feed.finish(throwing: CoreAPIError.malformed("core.v1.ObserveTimelineResponse"))
                try #require(
                    await HostedScreen.waitFor { measureEdge(of: list) < before - 0.5 ? true : nil } != nil,
                    "\(variant.name): the failure takes room above the foot")
                await settle(list)

                let edge = measureEdge(of: list)
                #expect(abs(list.contentOffset.y - list.bottomOffset) < 0.5, "\(variant.name): the list stayed down")
                let newest = try #require(
                    list.cellForItem(at: IndexPath(item: rows.count - 1, section: 0)),
                    "\(variant.name): the list is \(list.frame), from \(before) to \(edge)")
                let newestBottom = newest.convert(newest.bounds, to: nil).maxY
                #expect(newestBottom <= edge + 0.5, "\(variant.name): the newest row ends above the failure")
            }
        }

        @Test func theReadOnlyLineLeavesTheTimelineWhereTheComposerDoes() async throws {
            let variant = try #require(Variant.all.first { $0.text == .large })
            let composer = try await measureFoot(of: Self.makeChat(send: true), in: variant)
            let readOnly = try await measureFoot(of: Self.makeChat(send: false), in: variant)

            #expect(abs(composer - readOnly) < 0.5, "the composer's foot \(composer), the read-only line's \(readOnly)")
        }

        /// Where the timeline's rows end, in the window, its rows in and its chat's foot drawn.
        private func measureFoot(of chat: ChatRow, in variant: Variant) async throws -> CGFloat {
            var core = FakeCoreAPI()
            core.onObserveChat = { _ in AsyncThrowingStream { $0.yield(.snapshot([chat])) } }
            let rows = (0..<40).map { TimelineRow.makeSample("Message \($0)", fromMe: $0.isMultiple(of: 3)) }
            core.onObserveTimeline = { _ in AsyncThrowingStream { $0.yield(.snapshot(rows)) } }
            let host = try show(ConversationScreen(core: core, chatKey: chat.key), in: variant)
            defer { host.view.window?.rootViewController = nil }
            let window = try #require(host.view.window)
            let list = try #require(
                await HostedScreen.waitFor {
                    HostedScreen.findList(in: host.view).flatMap {
                        HostedScreen.countRows(in: $0) == rows.count ? $0 : nil
                    }
                })
            // The foot arrives with the chat's row, and the timeline's edge rises above the window's bottom with it.
            try #require(
                await HostedScreen.waitFor {
                    measureEdge(of: list) < window.bounds.maxY - window.safeAreaInsets.bottom - 1 ? true : nil
                } != nil)
            await settle(list)
            return measureEdge(of: list)
        }

        /// Where the timeline shows its last row, in the window: its frame's foot, less what it keeps under an inset.
        private func measureEdge(of list: UICollectionView) -> CGFloat {
            list.convert(list.bounds, to: nil).maxY - list.adjustedContentInset.bottom
        }

        /// The screen as the window's root, in the variant, as the app pushes it on its stack and as the screens'
        /// snapshots draw it.
        private func show(_ screen: ConversationScreen, in variant: Variant) throws -> UIHostingController<some View> {
            let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
            let window = try #require(scenes.first?.keyWindow)
            window.frame = window.screen.bounds
            let host = UIHostingController(rootView: variant.sized(NavigationStack { screen }))
            variant.apply(to: &host.traitOverrides)
            window.rootViewController = host
            return host
        }

        /// A group the account may post in, or one whose source takes no message from it.
        private static func makeChat(send: Bool) -> ChatRow {
            ChatRow(
                key: "family", title: "Family", kind: .group,
                capabilities: ChatCapabilities(send: send, reply: send, react: send, attach: send), initials: "F",
                history: ChatHistory(sync: .default))
        }

        /// Waits until the list's offset and its rows' edge have held still, its motion done.
        private func settle(_ list: UICollectionView) async {
            await HostedScreen.waitUntilStill { [list.contentOffset.y, measureEdge(of: list)] }
        }
    }
}
