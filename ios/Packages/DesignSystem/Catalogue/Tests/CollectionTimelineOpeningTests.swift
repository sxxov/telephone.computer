import SwiftUI
import Testing
import UIKit

@testable import DesignSystem

/// A chat taller than its room opens at its newest row, whole, from the first snapshot (RFC 6.4), in every variant.
/// Not on the board: the audit misreads a chat taller than its room (proposal 0034). It runs in the catalogue app's
/// window, where the list lays its cells out as on screen; the cells take the text size from the traits, the list's
/// SwiftUI from the environment.
@MainActor
struct CollectionTimelineOpeningTests {
    @Test func aChatTallerThanItsRoomOpensAtItsNewestRow() throws {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let window = try #require(scenes.first?.keyWindow)
        for variant in Variant.all {
            let host = UIHostingController(rootView: variant.sized(CollectionTimelineBoard.makeTallerChat()))
            variant.apply(to: &host.traitOverrides)
            host.view.frame = window.bounds
            window.addSubview(host.view)
            defer { host.view.removeFromSuperview() }
            host.view.layoutIfNeeded()

            let list = try #require(Self.findList(in: host.view), "\(variant.name)")
            list.layoutIfNeeded()
            #expect(list.contentSize.height > list.bounds.height, "\(variant.name)")
            #expect(abs(list.contentOffset.y - list.bottomOffset) < 0.5, "\(variant.name)")
            let last = list.numberOfItems(inSection: 0) - 1
            let newest = try #require(list.cellForItem(at: IndexPath(item: last, section: 0)), "\(variant.name)")
            #expect(list.bounds.contains(newest.frame), "\(variant.name)")
        }
    }

    private static func findList(in view: UIView) -> AnchoredCollectionView? {
        if let list = view as? AnchoredCollectionView { return list }
        return view.subviews.lazy.compactMap { findList(in: $0) }.first
    }
}
