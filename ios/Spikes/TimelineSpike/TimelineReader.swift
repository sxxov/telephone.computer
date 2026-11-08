import DesignSystem
import QuartzCore
import SwiftUI
import UIKit

/// TimelineFrame is one display frame of a timeline list, as the harness reads it, in the content's coordinates: each
/// visible row's top and bottom, and the viewport's top and bottom, the bottom being above the composer and the
/// keyboard. Each comes twice: where the list stands, and where the render server draws it while it animates.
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
    /// How far all the list's glides have had to travel, summed, since it opened, as the harness counts the glides the
    /// list starts. What an update adds to it is how far that update's rows rise on a glide rather than at once.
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

    /// How far the drawn viewport stands from where the list stands, while its offset animates: zero at rest.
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

/// Sampler reads a list's frame at the start of every display frame, at the display's highest rate, and hands it to
/// the meter.
final class Sampler: NSObject {
    private let read: (CFTimeInterval) -> TimelineFrame?
    private let meter: JumpMeter
    private var link: CADisplayLink?

    init(meter: JumpMeter, read: @escaping (CFTimeInterval) -> TimelineFrame?) {
        self.meter = meter
        self.read = read
    }

    func start() {
        guard link == nil else { return }
        let link = CADisplayLink(target: self, selector: #selector(tick))
        link.preferredFrameRateRange = CAFrameRateRange(minimum: 60, maximum: 120, preferred: 120)
        link.add(to: .main, forMode: .common)
        self.link = link
    }

    @objc private func tick(_ link: CADisplayLink) {
        if let frame = read(link.timestamp) {
            meter.frame(frame)
        }
    }
}

/// CollectionReader reads a CollectionTimeline's frames from the view tree alone: the collection view the window holds
/// as "timeline", its visible cells and their ids from its data source, its bounds and insets where it stands, and the
/// render server's presentation of both as drawn.
final class CollectionReader {
    private weak var view: UICollectionView?
    /// The glide animations already counted, by key and distance, while the view holds them.
    private var counted: Set<String> = []
    private var glided: CGFloat = 0

    func frame(at time: CFTimeInterval) -> TimelineFrame? {
        guard let view = view ?? find() else { return nil }
        // What changed since the last frame commits by the end of this one, laid out, before it draws: the harness
        // commits it now, so the render server's presentation and the view tree agree on what the frame draws.
        CATransaction.flush()
        count(glidesOf: view)
        let inset = view.adjustedContentInset
        let standing = view.bounds
        let drawn = view.layer.presentation()?.bounds ?? standing
        let viewport = (standing.minY + inset.top)...(standing.maxY - inset.bottom)
        let drawnViewport = (drawn.minY + inset.top)...(drawn.maxY - inset.bottom)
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
        let bottom = max(-inset.top, view.contentSize.height - standing.height + inset.bottom)
        return TimelineFrame(
            time: time, rows: rows, viewport: viewport, drawnViewport: drawnViewport,
            scrolling: view.isTracking || view.isDecelerating, glided: glided,
            blank: blank(in: view, drawnViewport), atBottom: view.contentOffset.y >= bottom - 1,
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

    /// Counts each glide the list has started since the last frame: an additive animation of its bounds on the glide
    /// spring, whose start is how far it has to travel. The keyboard's and the reply sheet's animations of the bounds
    /// run on other springs.
    private func count(glidesOf view: UIView) {
        var held: Set<String> = []
        for key in view.layer.animationKeys() ?? [] {
            guard let spring = view.layer.animation(forKey: key) as? CASpringAnimation, spring.isAdditive,
                spring.keyPath?.hasPrefix("bounds") == true, Self.isGlide(spring)
            else { continue }
            let distance = Self.distance(spring.fromValue)
            let mark = "\(key) \(distance)"
            held.insert(mark)
            if !counted.contains(mark) { glided += distance }
        }
        counted = held
    }

    private static func isGlide(_ spring: CASpringAnimation) -> Bool {
        let glide = Tokens.Motion.spatialGlide
        return abs(spring.mass - glide.mass) < 0.01 && abs(spring.stiffness - glide.stiffness) < 0.5
            && abs(spring.damping - glide.damping) < 0.5
    }

    /// The vertical start of an additive animation of the bounds or their origin: where it starts less where it ends.
    private static func distance(_ value: Any?) -> CGFloat {
        guard let value = value as? NSValue else { return 0 }
        return String(cString: value.objCType).hasPrefix("{CGRect") ? value.cgRectValue.minY : value.cgPointValue.y
    }

    /// How much of the drawn viewport, between the first row's top and the last row's bottom, no cell is drawn in.
    private func blank(in view: UICollectionView, _ drawn: ClosedRange<CGFloat>) -> CGFloat {
        let count = view.numberOfSections > 0 ? view.numberOfItems(inSection: 0) : 0
        guard count > 0,
            let first = view.layoutAttributesForItem(at: IndexPath(item: 0, section: 0))?.frame,
            let last = view.layoutAttributesForItem(at: IndexPath(item: count - 1, section: 0))?.frame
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
}
