import SwiftUI
import Testing
import UIKit

@testable import DesignSystem

/// A chat taller than its room opens at its newest row, whole, from the first snapshot (RFC 6.4). The board draws only
/// a chat shorter than its room, since the accessibility audit reads the rows a list lays out past its edge as clipped
/// text, so this holds the opening the board no longer shows. It runs in the catalogue app's window, where the list
/// lays its cells out as it does on screen.
@MainActor
struct TimelineOpeningTests {
    @Test func aChatTallerThanItsRoomOpensAtItsNewestRow() throws {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let window = try #require(scenes.first?.keyWindow)
        let host = UIHostingController(rootView: CollectionTimelineBoard.makeTallerChat())
        host.view.frame = window.bounds
        window.addSubview(host.view)
        defer { host.view.removeFromSuperview() }
        host.view.layoutIfNeeded()

        let list = try #require(Self.findList(in: host.view))
        list.layoutIfNeeded()
        #expect(list.contentSize.height > list.bounds.height)
        #expect(abs(list.contentOffset.y - list.bottomOffset) < 0.5)
        let last = list.numberOfItems(inSection: 0) - 1
        let newest = try #require(list.cellForItem(at: IndexPath(item: last, section: 0)))
        #expect(list.bounds.contains(newest.frame))
    }

    private static func findList(in view: UIView) -> AnchoredCollectionView? {
        if let list = view as? AnchoredCollectionView { return list }
        return view.subviews.lazy.compactMap { findList(in: $0) }.first
    }
}
