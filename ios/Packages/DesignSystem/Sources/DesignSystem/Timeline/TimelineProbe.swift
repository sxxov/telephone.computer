import QuartzCore
import UIKit

/// TimelineProbe is the jank harness's seam into a timeline list (RFC 6.4). While a list has one, it reports on every
/// display frame where its visible rows sit and whether it is scrolling. The app never sets one.
public final class TimelineProbe: NSObject {
    /// Frame is one display frame of a list, in its content's coordinates: each visible row's top and bottom, and the
    /// viewport's top and bottom, the bottom being above the composer and the keyboard.
    public struct Frame {
        public var time: CFTimeInterval
        public var rows: [AnyHashable: ClosedRange<CGFloat>]
        public var top: CGFloat
        public var bottom: CGFloat
        /// The list moves its content itself or under a finger: a drag, a deceleration or a glide to the bottom.
        public var scrolling: Bool
        /// The newest row's bottom is at the viewport's bottom.
        public var atBottom: Bool

        public init(
            time: CFTimeInterval, rows: [AnyHashable: ClosedRange<CGFloat>], top: CGFloat, bottom: CGFloat,
            scrolling: Bool, atBottom: Bool
        ) {
            self.time = time
            self.rows = rows
            self.top = top
            self.bottom = bottom
            self.scrolling = scrolling
            self.atBottom = atBottom
        }

        /// How far a row's bottom sits above the viewport's bottom, or nil when it is not visible.
        public func rise(of key: AnyHashable) -> CGFloat? {
            rows[key].map { bottom - $0.upperBound }
        }
    }

    /// Called on every display frame with the list's frame, once a list has the probe.
    public var onFrame: ((Frame) -> Void)?
    private var sample: ((CFTimeInterval) -> Frame?)?
    private var link: CADisplayLink?

    override public init() {
        super.init()
    }

    /// The list hands the probe how to read its frame; the probe reads it at the start of every display frame, at
    /// the display's highest rate.
    public func attach(_ sample: @escaping (CFTimeInterval) -> Frame?) {
        self.sample = sample
        guard link == nil else { return }
        let link = CADisplayLink(target: self, selector: #selector(tick))
        link.preferredFrameRateRange = CAFrameRateRange(minimum: 60, maximum: 120, preferred: 120)
        link.add(to: .main, forMode: .common)
        self.link = link
    }

    @objc private func tick(_ link: CADisplayLink) {
        if let frame = sample?(link.timestamp) {
            onFrame?(frame)
        }
    }
}
