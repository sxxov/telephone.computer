import SwiftUI
import UIKit

/// CollectionTimeline is a conversation's rows in a UICollectionView: a diffable data source keyed by row, each cell
/// SwiftUI through UIHostingConfiguration, sized by its content, oldest at the top and never inverted (RFC 6.4). It
/// is the one writer of its scroll position, chosen over a SwiftUI LazyVStack by the timeline spike's measurements
/// (V2-21, ios/Spikes):
/// - it opens at the newest row, the first snapshot whole;
/// - a change that lands outside the viewport moves nothing visible: it applies without animation, and the content
///   offset moves by what changed above in the same layout pass;
/// - a change inside the viewport animates in place;
/// - at the bottom it stays there: when a change moves the bottom, it glides there on the glide spring (C150), from
///   where the change left what is visible, and a drag catches the glide where it is drawn;
/// - when the viewport shrinks or grows (the keyboard, the reply sheet), the rows keep their place above its bottom.
public struct CollectionTimeline<Row: Identifiable & Equatable, Cell: View>: UIViewRepresentable
where Row.ID: Sendable {
    let rows: [Row]
    let probe: TimelineProbe?
    let cell: (Row) -> Cell

    public init(rows: [Row], probe: TimelineProbe? = nil, @ViewBuilder cell: @escaping (Row) -> Cell) {
        self.rows = rows
        self.probe = probe
        self.cell = cell
    }

    public func makeCoordinator() -> Coordinator { Coordinator() }

    public func makeUIView(context: Context) -> UICollectionView {
        let coordinator = context.coordinator
        coordinator.cell = cell
        let view = coordinator.make()
        if let probe {
            probe.attach { [weak coordinator] time in coordinator?.frame(at: time) }
        }
        return view
    }

    public func updateUIView(_ view: UICollectionView, context: Context) {
        context.coordinator.cell = cell
        context.coordinator.show(rows)
    }

    /// Coordinator owns the collection view, its data source and its scroll position.
    public final class Coordinator: NSObject, UICollectionViewDelegate {
        var cell: ((Row) -> Cell)?
        private var view: AnchoredCollectionView?
        private var source: UICollectionViewDiffableDataSource<Int, Row.ID>?
        private var rows: [Row.ID: Row] = [:]
        private var order: [Row.ID] = []
        /// The glides to the bottom under way: the update that started each, when it began, and how far it had to
        /// travel (from where it started less where it ends). UIKit does not count them as scrolling. A glide that
        /// starts while another runs adds to it, so the list glides until the last ends.
        private var glides: [Glide] = []
        /// How many updates the list has applied, and how far its glides have had to travel in all, for the probe.
        private var updates = 0
        private var glided: CGFloat = 0

        func make() -> UICollectionView {
            let view = AnchoredCollectionView(frame: .zero, collectionViewLayout: Self.layout())
            view.backgroundColor = .clear
            view.keyboardDismissMode = .interactive
            view.accessibilityIdentifier = "timeline"
            view.delegate = self
            view.willDrag = { [weak self] in self?.catchGlides() }
            let registration = RowRegistration<Row.ID> { [weak self] cell, _, id in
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

        /// Shows rows, keeping what is visible where it is unless the list is at the bottom.
        func show(_ next: [Row]) {
            guard let view, let source else { return }
            var byID: [Row.ID: Row] = [:]
            byID.reserveCapacity(next.count)
            var changed: [Row.ID] = []
            for row in next {
                if let old = rows[row.id], old != row { changed.append(row.id) }
                byID[row.id] = row
            }
            let ids = next.map(\.id)
            if ids == order && changed.isEmpty { return }
            var snapshot = NSDiffableDataSourceSnapshot<Int, Row.ID>()
            snapshot.appendSections([0])
            snapshot.appendItems(ids)
            snapshot.reconfigureItems(changed)
            let opening = order.isEmpty
            let place = Placement(before: order, after: ids, changed: changed, visible: visibleIDs())
            let wasAtBottom = opening || view.pinned
            updates += 1
            // The update moves the offset itself, from where it stands: unpinned, the view's layout passes during the
            // update leave the offset alone, rather than snap to the new bottom before the glide can start.
            view.pinned = false
            rows = byID
            order = ids
            if opening {
                source.applySnapshotUsingReloadData(snapshot)
                settleAtBottom()
                return
            }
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
            let end = view.contentOffset.y
            guard abs(end - start) > 0.5 else { return }
            view.contentOffset.y = start
            let update = updates
            let began = CACurrentMediaTime()
            let before = Set(view.layer.animationKeys() ?? [])
            let glide = Tokens.Motion.spatialGlide
            UIView.animate(springDuration: glide.duration, bounce: glide.bounce, options: .allowUserInteraction) {
                view.contentOffset.y = end
            } completion: { [weak self] _ in
                self?.glides.removeAll { $0.update == update }
            }
            let keys = (view.layer.animationKeys() ?? []).filter { !before.contains($0) }
            glides.append(Glide(update: update, began: began, distance: start - end, keys: keys))
            glided += start - end
        }

        /// A drag that starts while the list glides catches it where it is drawn, as a drag catches a fling: the
        /// glides stop, and the drag moves the rows from there.
        private func catchGlides() {
            guard let view, !glides.isEmpty, let drawn = view.layer.presentation()?.bounds.minY else { return }
            view.pinned = false
            for key in glides.flatMap(\.keys) {
                view.layer.removeAnimation(forKey: key)
            }
            glides = []
            view.contentOffset.y = drawn
        }

        /// Puts the newest row at the bottom before the first frame draws: the rows there size themselves once laid
        /// out, which moves the bottom, so it lays out until the bottom stays.
        private func settleAtBottom() {
            guard let view else { return }
            view.pinned = true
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

        private var atBottom: Bool {
            guard let view else { return true }
            return view.contentOffset.y >= bottomOffset - 1
        }

        /// The ids of the rows drawn on screen now or in the next 1/30 s of the list's glides, top first.
        private func visibleIDs() -> [Row.ID] {
            let now = CACurrentMediaTime()
            let drawn = viewport.offsetBy(dx: 0, dy: trailing(at: now))
                .union(viewport.offsetBy(dx: 0, dy: trailing(at: now + 1.0 / 30)))
            return laidOut(in: drawn).sorted { $0.1.minY < $1.1.minY }.map(\.0)
        }

        /// The viewport where the list stands, in its content: between the top bar and the composer.
        private var viewport: CGRect {
            guard let view else { return .zero }
            let inset = view.adjustedContentInset
            return CGRect(
                x: 0, y: view.contentOffset.y + inset.top, width: view.bounds.width,
                height: view.bounds.height - inset.top - inset.bottom)
        }

        /// How far the drawn viewport trails where the list stands at a moment: what its glides have still to
        /// travel on their spring.
        private func trailing(at time: CFTimeInterval) -> CGFloat {
            let spring = Tokens.Motion.spatialGlide
            return glides.reduce(0) { sum, glide in
                sum + glide.distance * (1 - spring.value(target: 1, time: max(0, time - glide.began)))
            }
        }

        /// The rows the layout places in a part of the content, and their frames: the layout's answer, which holds
        /// between a change and the cells' next pass.
        private func laidOut(in viewport: CGRect) -> [(Row.ID, CGRect)] {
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
        private func viewportTop(of id: Row.ID) -> CGFloat? {
            guard let view, let path = source?.indexPath(for: id),
                let attributes = view.layoutAttributesForItem(at: path)
            else { return nil }
            return attributes.frame.minY - view.contentOffset.y
        }

        /// The list's frame at a display frame: the viewport where the list stands less what its glides have still
        /// to travel, which is where it is drawn, and the rows the layout has there. Whether it is at the bottom is
        /// where the list stands.
        func frame(at time: CFTimeInterval) -> TimelineProbe.Frame? {
            guard let view else { return nil }
            let trailing = trailing(at: time)
            let drawn = viewport.offsetBy(dx: 0, dy: trailing)
            var places: [AnyHashable: ClosedRange<CGFloat>] = [:]
            for (id, frame) in laidOut(in: drawn) {
                places[AnyHashable(id)] = frame.minY...frame.maxY
            }
            let presented = view.layer.presentation().map { $0.bounds.minY + view.adjustedContentInset.top }
            return TimelineProbe.Frame(
                time: time, rows: places, top: drawn.minY, bottom: drawn.maxY,
                scrolling: view.isTracking || view.isDragging || view.isDecelerating, trailing: trailing,
                presented: presented, glided: glided, atBottom: atBottom, content: view.contentSize.height,
                updates: updates)
        }
    }
}

/// Glide is one of the list's glides to the bottom: the update that started it, when it began, how far it had to travel
/// (from where it started less where it ends), and its animations on the view's layer.
private struct Glide {
    let update: Int
    let began: CFTimeInterval
    let distance: CGFloat
    let keys: [String]
}

/// RowRegistration configures a timeline cell for a row's id.
private typealias RowRegistration<ID: Hashable> = UICollectionView.CellRegistration<UICollectionViewCell, ID>

/// Placement is where an update lands against the rows on screen before it.
struct Placement<ID: Hashable> {
    /// The update inserts, removes or changes a row on screen, or inserts one between two rows on screen.
    let inView: Bool
    /// The update adds rows after the newest.
    let appends: Bool
    /// The topmost row on screen that the update keeps, which stays where it is when the update lands elsewhere.
    let anchor: ID?

    init(before: [ID], after: [ID], changed: [ID], visible: [ID]) {
        let kept = Set(before).intersection(after)
        let onScreen = Set(visible)
        let newIndex = Dictionary(after.enumerated().map { ($1, $0) }, uniquingKeysWith: { first, _ in first })
        let keptVisible = visible.filter(kept.contains).compactMap { newIndex[$0] }
        var insertedInView = false
        if let low = keptVisible.min(), let high = keptVisible.max() {
            insertedInView = (low...high).contains { !kept.contains(after[$0]) }
        }
        let removedInView = visible.contains { !kept.contains($0) }
        let changedInView = changed.contains(where: onScreen.contains)
        inView = insertedInView || removedInView || changedInView
        appends = before.last.map { last in after.last != last && kept.contains(last) } ?? !after.isEmpty
        anchor = visible.first(where: kept.contains)
    }
}

/// AnchoredCollectionView keeps its rows' place above its bottom edge when its height changes, as when the keyboard
/// or the reply sheet raises the composer, so the newest rows rise with them in the same animation. While pinned, it
/// stays at the bottom through every layout pass, however the rows there settle their size.
final class AnchoredCollectionView: UICollectionView {
    /// The list stays at the bottom; the coordinator sets it, and the user's drag clears it.
    var pinned = false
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
        if pinned, !isTracking, !isDecelerating, abs(contentOffset.y - bottom) > 0.5 {
            contentOffset.y = bottom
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
