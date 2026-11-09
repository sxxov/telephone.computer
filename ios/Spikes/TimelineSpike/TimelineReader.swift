import DesignSystem
import QuartzCore
import SwiftUI
import UIKit

/// TimelineFrame is one display frame of a timeline list, as the harness reads it, in the content's coordinates: each
/// visible row's top and bottom, and the viewport's top and bottom, the bottom being above the composer and the
/// keyboard. Each comes twice: where the list stands, its glides and animations done, and where it is drawn.
struct TimelineFrame {
    /// A row's top and bottom, where the list stands and as drawn.
    struct Place {
        let standing: ClosedRange<CGFloat>
        let drawn: ClosedRange<CGFloat>
    }

    var time: CFTimeInterval
    /// The rows drawn in the drawn viewport.
    var rows: [AnyHashable: Place]
    var viewport: ClosedRange<CGFloat>
    var drawnViewport: ClosedRange<CGFloat>
    /// The content moves under a finger: a drag, or the deceleration after it.
    var scrolling: Bool
    /// How far all the list's glides have had to travel, summed, since it opened: the jump in what its glides have
    /// still to travel at each update the harness applies. What an update adds is how far that update's rows rise on a
    /// glide rather than at once.
    var glided: CGFloat
    /// How much of the drawn viewport that rows should fill no row is drawn in.
    var blank: CGFloat
    /// The newest row's bottom is at the viewport's bottom, where the list stands.
    var atBottom: Bool
    /// The height of all the rows, as the list has laid them out so far.
    var content: CGFloat
    /// How many updates the harness had applied when it read the frame, so a frame in which one lands is told from one
    /// in which none did. The meter sets it.
    var updates = 0

    /// How far the drawn viewport stands from where the list stands, while it glides: zero at rest.
    var trailing: CGFloat { drawnViewport.lowerBound - viewport.lowerBound }

    /// How far a row's bottom is drawn above the drawn viewport's bottom, or nil when it is not visible.
    func rise(of key: AnyHashable) -> CGFloat? {
        rows[key].map { drawnViewport.upperBound - $0.drawn.upperBound }
    }

    /// How far a row's bottom sits above the viewport's bottom where the list stands, its animations done.
    func standingRise(of key: AnyHashable) -> CGFloat? {
        rows[key].map { viewport.upperBound - $0.standing.upperBound }
    }
}

/// FrameReader reads a list's frames for the sampler.
protocol FrameReader: AnyObject {
    /// The list's frame, read once the changes of the display frame that started at `time` have committed.
    func frame(at time: CFTimeInterval) -> TimelineFrame?
}

/// Sampler reads a list's frame in every display frame, at the display's highest rate, and hands it to the meter. Its
/// own CADisplayLink marks each frame. It reads once the run loop has committed what changed in the frame (Core
/// Animation commits at order 2,000,000 as the run loop is about to wait), so it reads what the frame draws.
final class Sampler: NSObject {
    private let reader: any FrameReader
    private let meter: JumpMeter
    private var link: CADisplayLink?
    private var observer: CFRunLoopObserver?
    /// When the display frame still to be read started.
    private var pending: CFTimeInterval?

    init(meter: JumpMeter, reader: any FrameReader) {
        self.meter = meter
        self.reader = reader
    }

    func start() {
        guard link == nil else { return }
        let link = CADisplayLink(target: self, selector: #selector(tick))
        link.preferredFrameRateRange = .motion
        link.add(to: .main, forMode: .common)
        self.link = link
        let observer = CFRunLoopObserverCreateWithHandler(
            nil, CFRunLoopActivity.beforeWaiting.rawValue, true, 2_000_001
        ) { [weak self] _, _ in self?.read() }
        CFRunLoopAddObserver(CFRunLoopGetMain(), observer, .commonModes)
        self.observer = observer
    }

    @objc private func tick(_ link: CADisplayLink) {
        pending = link.timestamp
    }

    private func read() {
        guard let time = pending else { return }
        pending = nil
        if let frame = reader.frame(at: time) {
            meter.frame(frame)
        }
    }
}

/// CollectionReader reads a CollectionTimeline's frames from the view tree: the collection view the window holds as
/// "timeline", its visible cells and their ids from its data source, its bounds and insets, and the render server's
/// presentation of its cells as drawn. It reads where the list stands from the tree too, not from any reckoning of the
/// glide spring: a glide always heads for the bottom, so while one runs the list stands at the bottom offset, and how
/// far the drawn offset is from there is what its glides have still to travel (trailing), zero at rest. It sends the
/// harness's updates through the list: one that finds the list standing at the bottom glides it there, and the jump in
/// trailing it leaves is how far its rows rise on a glide rather than at once.
final class CollectionReader: FrameReader {
    private weak var view: UICollectionView?
    /// A glide is under way: an update found the list standing at the bottom and moved the bottom, and no drag has
    /// caught the glide since.
    private var gliding = false
    private var glided: CGFloat = 0

    /// How far the drawn offset is from the bottom while a glide runs, the sum of every glide still under way; zero at
    /// rest.
    private func trailing(of view: UIScrollView) -> CGFloat {
        gliding ? view.contentOffset.y - view.bottomOffset : 0
    }

    /// Sends an update through the list, and counts the glide it starts.
    func send(_ update: () -> Void) {
        guard let view = view ?? find() else { return update() }
        let before = trailing(of: view)
        let wasAtBottom = gliding || view.contentOffset.y >= view.bottomOffset - 1
        update()
        guard wasAtBottom else { return }
        let after = view.contentOffset.y - view.bottomOffset
        if abs(after - before) > 0.5 { glided += after - before }
        gliding = abs(after) > 0.5
    }

    func frame(at time: CFTimeInterval) -> TimelineFrame? {
        guard let view = view ?? find() else { return nil }
        // A layout the frame still owes happens when it commits, before it draws: the harness commits it now, so the
        // view tree is laid out as the frame draws it.
        CATransaction.flush()
        // A drag catches the glides where they are drawn; and a glide is done once the list is at the bottom.
        if view.isDragging || view.isDecelerating || abs(trailing(of: view)) < 0.01 { gliding = false }
        let trailing = trailing(of: view)
        let inset = view.adjustedContentInset
        let model = view.bounds
        let drawn = view.layer.presentation()?.bounds ?? model
        // While the composer's inset grows, the bounds can for a moment be shorter than the insets: nothing is visible.
        let top = model.minY + inset.top - trailing
        let viewport = top...max(top, model.maxY - inset.bottom - trailing)
        let drawnTop = drawn.minY + inset.top
        let drawnViewport = drawnTop...max(drawnTop, drawn.maxY - inset.bottom)
        let source = view.dataSource as? UICollectionViewDiffableDataSource<Int, String>
        var rows: [AnyHashable: TimelineFrame.Place] = [:]
        for cell in view.visibleCells {
            let shown = cell.layer.presentation()?.frame ?? cell.frame
            guard shown.maxY > drawnViewport.lowerBound, shown.minY < drawnViewport.upperBound,
                let path = view.indexPath(for: cell), let id = source?.itemIdentifier(for: path)
            else { continue }
            rows[id] = TimelineFrame.Place(
                standing: cell.frame.minY...cell.frame.maxY, drawn: shown.minY...shown.maxY)
        }
        return TimelineFrame(
            time: time, rows: rows, viewport: viewport, drawnViewport: drawnViewport,
            scrolling: view.isTracking || view.isDecelerating, glided: glided,
            blank: blank(in: view, drawnViewport), atBottom: model.minY - trailing >= view.bottomOffset - 1,
            content: view.contentSize.height)
    }

    /// The list in the window: the collection view whose accessibility identifier is "timeline".
    private func find() -> UICollectionView? {
        let windows = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows)
        var views: [UIView] = windows
        while let next = views.popLast() {
            if let list = next as? UICollectionView, list.accessibilityIdentifier == "timeline" {
                view = list
                return list
            }
            views.append(contentsOf: next.subviews)
        }
        return nil
    }

    /// How much of the drawn viewport, between the first row's top and the last row's bottom as drawn, no cell is
    /// drawn in. A row that grows or shrinks in its animation moves the content's end as it does.
    private func blank(in view: UICollectionView, _ drawn: ClosedRange<CGFloat>) -> CGFloat {
        let count = view.numberOfSections > 0 ? view.numberOfItems(inSection: 0) : 0
        guard count > 0, let first = Self.drawnFrame(of: IndexPath(item: 0, section: 0), in: view),
            let last = Self.drawnFrame(of: IndexPath(item: count - 1, section: 0), in: view)
        else { return 0 }
        let low = max(drawn.lowerBound, first.minY)
        let high = min(drawn.upperBound, last.maxY)
        guard high > low else { return 0 }
        let spans = view.subviews.compactMap { $0 as? UICollectionViewCell }.filter { !$0.isHidden }
            .map { $0.layer.presentation()?.frame ?? $0.frame }
            .filter { $0.maxY > low && $0.minY < high }
            .map { max($0.minY, low)...min($0.maxY, high) }
            .sorted { $0.lowerBound < $1.lowerBound }
        var covered: CGFloat = 0
        var reach = low
        for span in spans where span.upperBound > reach {
            covered += span.upperBound - max(span.lowerBound, reach)
            reach = span.upperBound
        }
        return high - low - covered
    }

    /// Where a row is drawn: its cell as the render server presents it, or where the layout puts it with no cell.
    private static func drawnFrame(of path: IndexPath, in view: UICollectionView) -> CGRect? {
        if let cell = view.cellForItem(at: path) { return cell.layer.presentation()?.frame ?? cell.frame }
        return view.layoutAttributesForItem(at: path)?.frame
    }
}
