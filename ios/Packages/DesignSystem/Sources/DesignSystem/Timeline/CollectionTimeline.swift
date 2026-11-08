import CoreClient
import SwiftUI
import UIKit

/// CollectionTimeline is a conversation's rows in a UICollectionView: a diffable data source keyed by row, each cell
/// SwiftUI through UIHostingConfiguration, sized by its content, oldest at the top and never inverted (RFC 6.4). It
/// is the one writer of its scroll position, chosen over a SwiftUI LazyVStack by the timeline spike's measurements
/// (V2-21, ios/Spikes):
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
        private weak var feed: TimelineFeed<Row>?
        private var rows: [String: Row] = [:]
        /// The row at the top, before which a change inserts the rows it puts at the top.
        private var first: String?
        /// The list's glides to the bottom, which UIKit does not count as scrolling.
        private let glide = ScrollGlide()

        func make() -> UICollectionView {
            let view = AnchoredCollectionView(frame: .zero, collectionViewLayout: Self.layout())
            view.backgroundColor = .clear
            view.keyboardDismissMode = .interactive
            view.accessibilityIdentifier = "timeline"
            view.delegate = self
            view.glide = glide
            view.willDrag = { [weak self] in self?.catchGlides() }
            let registration = RowRegistration<String> { [weak self] cell, _, id in
                guard let self, let row = rows[id], let draw = self.cell else { return }
                cell.contentConfiguration = UIHostingConfiguration { draw(row) }.margins(.all, 0)
            }
            source = UICollectionViewDiffableDataSource(collectionView: view) { view, path, id in
                view.dequeueConfiguredReusableCell(using: registration, for: path, item: id)
            }
            self.view = view
            return view
        }

        /// One full-width row per item, as tall as its content; the estimate is a one-line bubble. Each row sets the
        /// room above itself, so the list adds none between them; it keeps the screen's margin at its sides.
        private static func layout() -> UICollectionViewLayout {
            let estimate = UIFont.preferredFont(forTextStyle: .body).lineHeight * 2 + Tokens.Space.x5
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
                rows = Dictionary(all.map { ($0.key, $0) }, uniquingKeysWith: { _, last in last })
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
                land(snapshot, Placement(keys, visible: visibleIDs()))
            }
        }

        /// Applies one change to the rows and to the snapshot, as the core states it.
        private func apply(_ change: RowChange, rows changed: [Row], to snapshot: inout RowSnapshot) {
            switch change {
            case .insert(let insert):
                let row = changed[Int(insert.row)]
                rows[row.key] = row
                place(row.key, after: insert.afterKey, in: &snapshot)
            case .update(let update):
                let row = changed[Int(update.row)]
                rows[row.key] = row
                snapshot.reconfigureItems([row.key])
            case .remove(let remove):
                rows[remove.key] = nil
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
                let anchor = place.anchor.flatMap { id in viewportTop(of: id).map { (id, $0) } }
                UIView.performWithoutAnimation { source.apply(snapshot, animatingDifferences: false) }
                view.layoutIfNeeded()
                view.holding = false
                if let (id, top) = anchor, let now = viewportTop(of: id) {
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
            glide.glide(view, from: start, to: bottomOffset)
        }

        /// A drag that starts while the list glides catches it where it is drawn, and the drag moves the rows from
        /// there.
        private func catchGlides() {
            view?.pinned = false
            glide.catchGlides()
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
                if abs(view.contentOffset.y - bottomOffset) < 0.5 { return }
                view.contentOffset.y = bottomOffset
            }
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

        private var bottomOffset: CGFloat {
            guard let view else { return 0 }
            let inset = view.adjustedContentInset
            return max(-inset.top, view.contentSize.height - view.bounds.height + inset.bottom)
        }

        /// The list stands at the bottom, its glides done.
        private var atBottom: Bool {
            guard let view else { return true }
            return view.contentOffset.y - glide.trailing >= bottomOffset - 1
        }

        /// The ids of the rows drawn on screen now, or in the list's glides over the next 1/30 s (four frames at the
        /// display's 120 Hz), top first.
        private func visibleIDs() -> [String] {
            let ahead = glide.trailing(at: CACurrentMediaTime() + 1.0 / 30) - glide.trailing
            let drawn = viewport.union(viewport.offsetBy(dx: 0, dy: ahead))
            return laidOut(in: drawn).sorted { $0.1.minY < $1.1.minY }.map(\.0)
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
        private func laidOut(in viewport: CGRect) -> [(String, CGRect)] {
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
        private func viewportTop(of id: String) -> CGFloat? {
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

/// AnchoredCollectionView keeps its rows' place above its bottom edge when its height changes, as when the keyboard
/// or the reply sheet raises the composer, so the newest rows rise with them in the same animation. While pinned, it
/// stays at the bottom through every layout pass, however the rows there settle their size, but for what its glides
/// have still to travel.
final class AnchoredCollectionView: UICollectionView {
    /// The list stays at the bottom; the coordinator sets it, and the user's drag clears it.
    var pinned = false
    /// The list's glides, which move it to the bottom frame by frame.
    var glide: ScrollGlide?
    /// The coordinator lays the rows out at the bottom itself, where its glides have yet to take it.
    var settling = false
    /// While the coordinator applies an update, the view refuses writes to its offset; the coordinator writes it once
    /// the update has applied.
    var holding = false
    private var height: CGFloat = 0
    /// Where the bottom edge stood in the content when the height last changed, and the offset set to keep it there.
    /// A height that changes over many frames moves the offset from the edge each time, not by each change, so the
    /// view's rounding of the offset does not add up.
    private var held: (edge: CGFloat, offset: CGFloat)?

    override func layoutSubviews() {
        if bounds.height != height {
            let edge = held.flatMap { $0.offset == contentOffset.y ? $0.edge : nil } ?? contentOffset.y + height
            contentOffset.y = min(max(edge - bounds.height, -adjustedContentInset.top), bottom)
            held = (edge, contentOffset.y)
        }
        height = bounds.height
        super.layoutSubviews()
        let target = bottom + (settling ? 0 : glide?.trailing ?? 0)
        if pinned, !isTracking, !isDecelerating, abs(contentOffset.y - target) > 0.5 {
            contentOffset.y = target
            super.layoutSubviews()
        }
    }

    override var contentOffset: CGPoint {
        get { super.contentOffset }
        set { if !holding { super.contentOffset = newValue } }
    }

    /// Called as a drag is about to begin, before the view takes the offset the drag moves from.
    var willDrag: (() -> Void)?

    override func gestureRecognizerShouldBegin(_ gesture: UIGestureRecognizer) -> Bool {
        guard super.gestureRecognizerShouldBegin(gesture) else { return false }
        if gesture === panGestureRecognizer { willDrag?() }
        return true
    }

    override func setContentOffset(_ offset: CGPoint, animated: Bool) {
        if !holding { super.setContentOffset(offset, animated: animated) }
    }

    private var bottom: CGFloat {
        max(-adjustedContentInset.top, contentSize.height - bounds.height + adjustedContentInset.bottom)
    }
}
