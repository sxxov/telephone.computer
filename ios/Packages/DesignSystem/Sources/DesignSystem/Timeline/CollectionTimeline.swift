import CoreClient
import SwiftUI
import UIKit

/// CollectionTimeline is a conversation's rows in a UICollectionView: a diffable data source keyed by row, each cell
/// SwiftUI through UIHostingConfiguration, sized by its content, oldest at the top and never inverted (RFC 6.4). It
/// is the one writer of its scroll position, chosen over a SwiftUI LazyVStack by the timeline benchmark's measurements
/// (ios/Benchmark):
/// - it shows its feed's updates, applying each one's changes as the core states them;
/// - it opens at the newest row, the first snapshot whole;
/// - a change that lands outside the viewport moves nothing visible: it applies without animation, and the content
///   offset moves by what changed above in the same layout pass;
/// - a change inside the viewport animates in place;
/// - at the bottom it stays there: when a change moves the bottom, it glides there on the glide spring (C150), from
///   where the change left what is visible, and a drag catches the glide where it is drawn;
/// - when the viewport shrinks or grows (the keyboard, the reply sheet), the rows keep their place above its bottom.
public struct CollectionTimeline<Row: ObservedRow, Cell: View>: UIViewRepresentable {
    let feed: TimelineFeed<Row>
    let cell: (Row) -> Cell

    public init(feed: TimelineFeed<Row>, @ViewBuilder cell: @escaping (Row) -> Cell) {
        self.feed = feed
        self.cell = cell
    }

    public func makeCoordinator() -> Coordinator { Coordinator() }

    public func makeUIView(context: Context) -> UICollectionView {
        context.coordinator.cell = cell
        let view = context.coordinator.make()
        context.coordinator.show(feed)
        return view
    }

    public func updateUIView(_ view: UICollectionView, context: Context) {
        context.coordinator.cell = cell
        context.coordinator.show(feed)
    }

    /// Coordinator owns the collection view, its data source and its scroll position.
    public final class Coordinator: NSObject, UICollectionViewDelegate {
        var cell: ((Row) -> Cell)?
        private var view: AnchoredCollectionView?
        private var source: UICollectionViewDiffableDataSource<Int, String>?
        /// The feed the list shows. Its rows are the snapshot's items, in order: each update reaches the feed's rows
        /// before the snapshot, so a cell reads its row at its index path.
        private weak var feed: TimelineFeed<Row>?
        /// The row at the top, before which a change inserts the rows it puts at the top.
        private var first: String?
        /// The list's glides to the bottom, which UIKit does not count as scrolling.
        private let glide = ScrollGlide()

        func make() -> UICollectionView {
            let view = AnchoredCollectionView(frame: .zero, collectionViewLayout: Self.makeLayout())
            view.backgroundColor = .clear
            view.keyboardDismissMode = .interactive
            view.accessibilityIdentifier = "timeline"
            view.delegate = self
            view.glide = glide
            view.willDrag = { [weak self] in self?.stopGlides() }
            let registration = RowRegistration<String> { [weak self] cell, path, _ in
                self?.draw(path, in: cell)
            }
            source = UICollectionViewDiffableDataSource(collectionView: view) { view, path, id in
                view.dequeueConfiguredReusableCell(using: registration, for: path, item: id)
            }
            self.view = view
            return view
        }

        /// One full-width row per item, as tall as its content; the estimate is a one-line bubble. Each row sets the
        /// room above itself, so the list adds none between them; it keeps the screen's margin at its sides.
        private static func makeLayout() -> UICollectionViewLayout {
            let line = UIFont.preferredFont(forTextStyle: Tokens.UIKitTextStyle.body).lineHeight
            let estimate = line * 2 + Tokens.Space.x5
            let size = NSCollectionLayoutSize(
                widthDimension: .fractionalWidth(1), heightDimension: .estimated(estimate))
            let group = NSCollectionLayoutGroup.vertical(
                layoutSize: size, subitems: [NSCollectionLayoutItem(layoutSize: size)])
            let section = NSCollectionLayoutSection(group: group)
            section.contentInsets = NSDirectionalEdgeInsets(
                top: Tokens.Space.x2, leading: Tokens.Layout.screenMarginList, bottom: Tokens.Space.x2,
                trailing: Tokens.Layout.screenMarginList)
            return UICollectionViewCompositionalLayout(section: section)
        }

        /// Shows a feed: its rows so far, then each update it sends.
        func show(_ next: TimelineFeed<Row>) {
            guard feed !== next else { return }
            feed?.list = nil
            feed = next
            next.list = { [weak self] in self?.apply($0) }
            if !next.rows.isEmpty { apply(.snapshot(next.rows)) }
        }

        /// Applies an update, keeping what is visible where it is unless the list is at the bottom. A snapshot replaces
        /// the rows, as when the list opens, and shows the newest.
        private func apply(_ update: Observed<Row>) {
            guard let source else { return }
            switch update {
            case .snapshot(let all):
                first = all.first?.key
                var snapshot = RowSnapshot()
                snapshot.appendSections([0])
                snapshot.appendItems(all.map(\.key))
                view?.pinned = false
                source.applySnapshotUsingReloadData(snapshot)
                settleAtBottom()
            case .changes(let changed, let changes):
                guard let keys = update.keys else { return }
                var snapshot = source.snapshot()
                for change in changes {
                    apply(change, rows: changed, to: &snapshot)
                }
                land(snapshot, Placement(keys, visible: listVisibleIDs()))
            }
        }

        /// Applies one change to the snapshot, as the core states it.
        private func apply(_ change: RowChange, rows changed: [Row], to snapshot: inout RowSnapshot) {
            switch change {
            case .insert(let insert):
                place(changed[Int(insert.row)].key, after: insert.afterKey, in: &snapshot)
            case .update(let update):
                snapshot.reconfigureItems([changed[Int(update.row)].key])
            case .remove(let remove):
                if first == remove.key { first = nil }
                snapshot.deleteItems([remove.key])
                if first == nil { first = snapshot.itemIdentifiers.first }
            case .move(let move):
                if first == move.key {
                    first = nil
                    snapshot.deleteItems([move.key])
                    first = snapshot.itemIdentifiers.first
                } else {
                    snapshot.deleteItems([move.key])
                }
                place(move.key, after: move.afterKey, in: &snapshot)
            }
        }

        /// Puts a row after another, or at the top for the empty key.
        private func place(_ key: String, after: String, in snapshot: inout RowSnapshot) {
            if !after.isEmpty {
                snapshot.insertItems([key], afterItem: after)
            } else if let first {
                snapshot.insertItems([key], beforeItem: first)
            } else {
                snapshot.appendItems([key], toSection: 0)
            }
            if after.isEmpty { first = key }
        }

        /// Lands an update's snapshot where the placement says, keeping what is visible where it is unless the list is
        /// at the bottom.
        private func land(_ snapshot: RowSnapshot, _ place: Placement) {
            guard let view, let source else { return }
            let wasAtBottom = view.pinned
            // The update moves the offset itself, from where it stands: unpinned, the view's layout passes during the
            // update leave the offset alone, rather than snap to the new bottom before the glide can start.
            view.pinned = false
            // The view holds its offset while the update applies: the collection view would otherwise move it to fit
            // shorter content, in the update's own animation, and the list is the one writer of its position.
            view.holding = true
            if place.inView {
                source.apply(snapshot, animatingDifferences: true)
                view.layoutIfNeeded()
                view.holding = false
            } else {
                let anchor = place.anchor.flatMap { id in measureViewportTop(of: id).map { (id, $0) } }
                UIView.performWithoutAnimation { source.apply(snapshot, animatingDifferences: false) }
                view.layoutIfNeeded()
                view.holding = false
                if let (id, top) = anchor, let now = measureViewportTop(of: id) {
                    view.contentOffset.y += now - top
                }
            }
            if wasAtBottom { glideToBottom() }
        }

        /// Glides to the bottom on the glide spring, from where the update left the rows on screen. The new rows there
        /// are sized first, at the bottom and back within this pass, so the glide ends where the content does. The
        /// list takes touches as it glides, and a drag catches it.
        private func glideToBottom() {
            guard let view else { return }
            let start = view.contentOffset.y
            settleAtBottom()
            glide.glide(view, from: start, to: view.bottomOffset)
        }

        /// A drag that starts while the list glides catches it where it is drawn, and the drag moves the rows from
        /// there.
        private func stopGlides() {
            view?.pinned = false
            glide.stopGlides()
        }

        /// Puts the newest row at the bottom before the frame draws: the rows there size themselves once laid out,
        /// which moves the bottom, so it lays out until the bottom stays.
        private func settleAtBottom() {
            guard let view else { return }
            view.pinned = true
            view.settling = true
            defer { view.settling = false }
            for _ in 0..<8 {
                view.layoutIfNeeded()
                if abs(view.contentOffset.y - view.bottomOffset) < 0.5 { return }
                view.contentOffset.y = view.bottomOffset
            }
        }

        /// Draws the row at path in cell, in the SwiftUI the list is given.
        private func draw(_ path: IndexPath, in cell: UICollectionViewCell) {
            guard let row = feed?.rows[path.item], let draw = self.cell else { return }
            cell.contentConfiguration = UIHostingConfiguration { draw(row) }.margins(.all, 0)
        }

        /// A cell off the screen lets go of its row's SwiftUI. Kept in the hidden cell, that SwiftUI still answers the
        /// accessibility audit, which reads its text as clipped at the larger text sizes it tries and names no
        /// element; hiding the cell from accessibility does not stop it, and a list of UIKit's own text cells has none
        /// of it (proposal 0034).
        public func collectionView(
            _ collectionView: UICollectionView, didEndDisplaying cell: UICollectionViewCell,
            forItemAt indexPath: IndexPath
        ) {
            cell.contentConfiguration = nil
        }

        /// UIKit can show a cell again without dequeuing it, as when a row leaves the screen and comes back within a
        /// layout pass, so the row is drawn again here.
        public func collectionView(
            _ collectionView: UICollectionView, willDisplay cell: UICollectionViewCell, forItemAt indexPath: IndexPath
        ) {
            if cell.contentConfiguration == nil { draw(indexPath, in: cell) }
        }

        // The user's drag unpins the list; where it comes to rest pins it again if that is the bottom.
        public func scrollViewWillBeginDragging(_ scrollView: UIScrollView) {
            view?.pinned = false
        }

        public func scrollViewDidEndDragging(_ scrollView: UIScrollView, willDecelerate decelerate: Bool) {
            if !decelerate { view?.pinned = atBottom }
        }

        public func scrollViewDidEndDecelerating(_ scrollView: UIScrollView) {
            view?.pinned = atBottom
        }

        public func scrollViewDidScrollToTop(_ scrollView: UIScrollView) {
            view?.pinned = atBottom
        }

        /// The list stands at the bottom, its glides done.
        private var atBottom: Bool {
            guard let view else { return true }
            return view.contentOffset.y - glide.trailing >= view.bottomOffset - 1
        }

        /// The ids of the rows drawn on screen now, or in the list's glides over the next few frames at the display's
        /// full rate, top first: a row a glide brings in before the update lands counts as on screen.
        private func listVisibleIDs() -> [String] {
            let ahead = glide.measureTrailing(at: CACurrentMediaTime() + 1.0 / 30) - glide.trailing
            let drawn = viewport.union(viewport.offsetBy(dx: 0, dy: ahead))
            return listLaidOutRows(in: drawn).sorted { $0.1.minY < $1.1.minY }.map(\.0)
        }

        /// The viewport where the list is drawn, in its content: between the top bar and the composer.
        private var viewport: CGRect {
            guard let view else { return .zero }
            let inset = view.adjustedContentInset
            return CGRect(
                x: 0, y: view.contentOffset.y + inset.top, width: view.bounds.width,
                height: view.bounds.height - inset.top - inset.bottom)
        }

        /// The rows the layout places in a part of the content, and their frames: the layout's answer, which holds
        /// between a change and the cells' next pass.
        private func listLaidOutRows(in viewport: CGRect) -> [(String, CGRect)] {
            guard let view, let source else { return [] }
            let attributes = view.collectionViewLayout.layoutAttributesForElements(in: viewport) ?? []
            return attributes.compactMap { item in
                guard item.representedElementCategory == .cell, item.frame.intersects(viewport),
                    let id = source.itemIdentifier(for: item.indexPath)
                else { return nil }
                return (id, item.frame)
            }
        }

        /// A row's top, in points from the top of the viewport, or nil when it has no layout.
        private func measureViewportTop(of id: String) -> CGFloat? {
            guard let view, let path = source?.indexPath(for: id),
                let attributes = view.layoutAttributesForItem(at: path)
            else { return nil }
            return attributes.frame.minY - view.contentOffset.y
        }
    }
}

/// RowRegistration configures a timeline cell for a row's id.
private typealias RowRegistration<ID: Hashable> = UICollectionView.CellRegistration<UICollectionViewCell, ID>

/// RowSnapshot is the list's rows by key, as its data source shows them.
private typealias RowSnapshot = NSDiffableDataSourceSnapshot<Int, String>

/// Placement is where an update lands against the rows on screen before it, from the keys its changes name.
struct Placement {
    /// The update inserts, removes, changes or moves a row on screen, or puts one between two rows on screen: after a
    /// row on screen other than the lowest.
    let inView: Bool
    /// The topmost row on screen that the update keeps, which stays where it is when the update lands elsewhere.
    let anchor: String?

    init(_ keys: RowKeys, visible: [String]) {
        let onScreen = Set(visible)
        let lowest = visible.last
        let between = keys.after.contains { $0 != lowest && onScreen.contains($0) }
        inView =
            between || !keys.removed.isDisjoint(with: onScreen) || !keys.changed.isDisjoint(with: onScreen)
            || !keys.moved.isDisjoint(with: onScreen)
        anchor = visible.first { !keys.removed.contains($0) }
    }
}

#if DEBUG
    /// The list as a chat taller than its room and one shorter show it.
    struct CollectionTimelineBoard: BoardSource {
        /// The room a conversation gives the list between its bars; a board has no screen to fill.
        private static let screenRoom: CGFloat = 360

        var board: Board {
            Board(page: .conversation) {
                Sample("A chat taller than its room opens at the newest row, every row drawn") { Self.makeTallerChat() }
                Sample("A chat shorter than its room starts at the top") {
                    CollectionTimeline(feed: Self.makeFeed(Array(Self.chat.prefix(2))), cell: Self.makeBubble)
                        .frame(height: Self.screenRoom)
                }
            }
        }

        /// The whole chat, taller than its room.
        static func makeTallerChat() -> some View {
            CollectionTimeline(feed: makeFeed(chat), cell: makeBubble).frame(height: screenRoom)
        }

        private static let chat: [TimelineRow] = [
            .makeSample("Are we still on for lunch tomorrow?"),
            .makeSample("Yes! 12:15 at the usual place?", fromMe: true),
            .makeSample("Perfect. Can you book a table by the window?"),
            .makeSample("Booked, under my name", fromMe: true),
            .makeSample("I might be ten minutes late, the train is slow today", run: .first),
            .makeSample("Order me the soup if they have it", run: .last),
            .makeSample("No rush, I'll order the drinks", fromMe: true, status: .delivered),
            .makeSample("You're the best"),
            .makeSample("Bringing the book you lent me", fromMe: true, status: .sent),
        ]

        private static func makeBubble(_ row: TimelineRow) -> Bubble {
            Bubble(row, time: "09:41")
        }

        /// A feed that has sent the rows whole, as the core's first snapshot does.
        private static func makeFeed(_ rows: [TimelineRow]) -> TimelineFeed<TimelineRow> {
            let feed = TimelineFeed<TimelineRow>()
            feed.send(.snapshot(rows))
            return feed
        }
    }

    #Preview("CollectionTimeline") { CollectionTimelineBoard() }
#endif
