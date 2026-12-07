import SwiftUI
import Testing
import UIKit

@testable import DesignSystem

/// The board's chat taller than its room, opened in the catalogue app's window in every variant, where the list lays
/// its cells out as on screen; the cells take the text size from the traits, the list's SwiftUI from the environment.
@MainActor
struct CollectionTimelineTallerChatTests {
    /// It opens at its newest row, whole, from the first snapshot (RFC 6.4).
    @Test func aChatTallerThanItsRoomOpensAtItsNewestRow() throws {
        try Self.openTallerChat { list, variant in
            #expect(list.contentSize.height > list.bounds.height, "\(variant.name)")
            #expect(abs(list.contentOffset.y - list.bottomOffset) < 0.5, "\(variant.name)")
            let last = list.numberOfItems(inSection: 0) - 1
            let newest = try #require(list.cellForItem(at: IndexPath(item: last, section: 0)), "\(variant.name)")
            #expect(list.bounds.contains(newest.frame), "\(variant.name)")
        }
    }

    /// Opening at the newest row takes the oldest rows off the screen, and the cells that drew them wait for reuse
    /// with no SwiftUI content: hosted text kept in a cell off the screen is what the accessibility audit read as
    /// clipped, naming no element (proposal 0034). A cell the list shows again without dequeuing it draws its row.
    @Test func onlyTheRowsOnTheScreenHoldContent() throws {
        try Self.openTallerChat { list, variant in
            let shown = Set(list.visibleCells.map(ObjectIdentifier.init))
            let waiting = list.subviews.compactMap { $0 as? UICollectionViewCell }
                .filter { !shown.contains(ObjectIdentifier($0)) }
            #expect(!waiting.isEmpty, "\(variant.name)")
            for cell in waiting {
                #expect(cell.contentConfiguration == nil, "\(variant.name)")
            }
            for cell in list.visibleCells {
                #expect(cell.contentConfiguration != nil, "\(variant.name)")
            }
        }
    }

    /// Opens the taller chat in each variant and hands its list, laid out, to check.
    private static func openTallerChat(
        _ check: (AnchoredCollectionView, Variant) throws -> Void
    ) throws {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let window = try #require(scenes.first?.keyWindow)
        for variant in Variant.all {
            let host = UIHostingController(rootView: variant.sized(CollectionTimelineBoard.makeTallerChat()))
            variant.apply(to: &host.traitOverrides)
            host.view.frame = window.bounds
            window.addSubview(host.view)
            defer { host.view.removeFromSuperview() }
            host.view.layoutIfNeeded()

            let list = try #require(findList(in: host.view), "\(variant.name)")
            list.layoutIfNeeded()
            try check(list, variant)
        }
    }

    private static func findList(in view: UIView) -> AnchoredCollectionView? {
        if let list = view as? AnchoredCollectionView { return list }
        return view.subviews.lazy.compactMap { findList(in: $0) }.first
    }
}
