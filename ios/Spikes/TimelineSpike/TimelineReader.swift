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
    /// How far all the list's glides have had to travel, summed, since it opened, as the harness counts the glides its
    /// updates start. What an update adds to it is how far that update's rows rise on a glide rather than at once.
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

/// Tick is a display frame, as the sampler's link gives it: when it starts, and when it will be shown.
struct Tick {
    let start: CFTimeInterval
    let shown: CFTimeInterval
}

/// FrameReader reads a list's frames for the sampler.
protocol FrameReader: AnyObject {
    /// Called as each display frame starts, before anything changes in it.
    func tick(_ tick: Tick)
    /// The list's frame, read once the frame's changes have committed.
    func frame(at tick: Tick) -> TimelineFrame?
}

/// Sampler reads a list's frame in every display frame, at the display's highest rate, and hands it to the meter. Its
/// own CADisplayLink marks each frame. It reads once the run loop has committed what changed in the frame (Core
/// Animation commits at order 2,000,000 as the run loop is about to wait), so it reads what the frame draws.
final class Sampler: NSObject {
    private let reader: any FrameReader
    private let meter: JumpMeter
    private var link: CADisplayLink?
    private var observer: CFRunLoopObserver?
    private var pending: Tick?

    init(meter: JumpMeter, reader: any FrameReader) {
        self.meter = meter
        self.reader = reader
    }

    func start() {
        guard link == nil else { return }
        let link = CADisplayLink(target: self, selector: #selector(tick))
        link.preferredFrameRateRange = CAFrameRateRange(minimum: 60, maximum: 120, preferred: 120)
        link.add(to: .main, forMode: .common)
        self.link = link
        let observer = CFRunLoopObserverCreateWithHandler(
            nil, CFRunLoopActivity.beforeWaiting.rawValue, true, 2_000_001
        ) { [weak self] _, _ in self?.read() }
        CFRunLoopAddObserver(CFRunLoopGetMain(), observer, .commonModes)
        self.observer = observer
    }

    @objc private func tick(_ link: CADisplayLink) {
        let tick = Tick(start: link.timestamp, shown: link.targetTimestamp)
        reader.tick(tick)
        pending = tick
    }

    private func read() {
        guard let tick = pending else { return }
        pending = nil
        if let frame = reader.frame(at: tick) {
            meter.frame(frame)
        }
    }
}

/// CollectionReader reads a CollectionTimeline's frames from the view tree: the collection view the window holds as
/// "timeline", its visible cells and their ids from its data source, its bounds and insets, and the render server's
/// presentation of its cells as drawn. It sends the harness's updates through the list, and counts the glides they
/// start: a list standing at the bottom glides from where an update left its rows to the new bottom. It runs each
/// glide on the glide spring as the design system's glide promises to (Motion/ScrollGlide.swift), from the first frame
/// after it starts, and takes where the list is drawn less where the glides still have to travel as where it stands.
/// That is its own reckoning, not the glide's code, so a list that moves otherwise is seen to move.
final class CollectionReader: FrameReader {
    private weak var view: UICollectionView?
    private var glides: [Glide] = []
    private var glided: CGFloat = 0
    /// The frame the glides last moved in.
    private var last: Tick?

    /// How far the glides have still to travel, as the last frame left them.
    private var trailing: CGFloat {
        glides.reduce(0) { sum, glide in sum + glide.left(at: last?.shown ?? 0) }
    }

    func tick(_ tick: Tick) {
        for index in glides.indices where glides[index].began == nil {
            glides[index].began = tick.start
        }
        glides.removeAll { abs($0.left(at: tick.shown)) < 0.01 }
        last = tick
    }

    /// Sends an update through the list, and counts the glide it starts.
    func send(_ update: () -> Void) {
        guard let view = view ?? find() else { return update() }
        let before = trailing
        let wasAtBottom = view.contentOffset.y - before >= Self.bottom(of: view) - 1
        update()
        guard wasAtBottom else { return }
        let distance = view.contentOffset.y - Self.bottom(of: view) - before
        if abs(distance) > 0.5 {
            glides.append(Glide(began: nil, distance: distance))
            glided += distance
        }
    }

    func frame(at tick: Tick) -> TimelineFrame? {
        guard let view = view ?? find() else { return nil }
        // A layout the frame still owes happens when it commits, before it draws: the harness commits it now, so the
        // view tree is laid out as the frame draws it.
        CATransaction.flush()
        // A drag catches the glides where they are drawn.
        if view.isDragging || view.isDecelerating { glides = [] }
        let trailing = trailing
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
            time: tick.start, rows: rows, viewport: viewport, drawnViewport: drawnViewport,
            scrolling: view.isTracking || view.isDecelerating, glided: glided,
            blank: blank(in: view, drawnViewport), atBottom: model.minY - trailing >= Self.bottom(of: view) - 1,
            content: view.contentSize.height)
    }

    private static func bottom(of view: UIScrollView) -> CGFloat {
        let inset = view.adjustedContentInset
        return max(-inset.top, view.contentSize.height - view.bounds.height + inset.bottom)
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

/// Glide is one glide the harness has seen the list start: the start of the display frame it began at, once it has,
/// and how far it had to travel (from where it started less where it ends).
private struct Glide {
    var began: CFTimeInterval?
    let distance: CGFloat

    /// How far it has still to travel at a moment, on the glide spring; one not yet begun has all its way to go.
    func left(at time: CFTimeInterval) -> CGFloat {
        distance * (1 - Tokens.Motion.spatialGlide.value(target: 1, time: max(0, time - (began ?? time))))
    }
}
