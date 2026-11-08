import QuartzCore
import UIKit

/// TimelineProbe is the jank harness's seam into a timeline list (RFC 6.4). While a list has one, it reports on every
/// display frame where its visible rows sit and whether it is scrolling. The app never sets one.
public final class TimelineProbe: NSObject {
    /// Frame is one display frame of a list, in its content's coordinates: each visible row's top and bottom, and the
    /// viewport's top and bottom as drawn, the bottom being above the composer and the keyboard.
    public struct Frame {
        public var time: CFTimeInterval
        public var rows: [AnyHashable: ClosedRange<CGFloat>]
        public var top: CGFloat
        public var bottom: CGFloat
        /// The content moves under a finger: a drag, or the deceleration after it.
        public var scrolling: Bool
        /// How far the drawn viewport trails where the list stands while it glides on its spring; zero at rest.
        public var trailing: CGFloat
        /// The viewport's top as the render server presents it, when the list can tell: a check on top, which it
        /// trails by up to a frame of the glide.
        public var presented: CGFloat?
        /// How far all the list's glides have had to travel, summed, since it opened. What an update adds to it is how
        /// far that update's rows rise on a glide rather than at once.
        public var glided: CGFloat
        /// The newest row's bottom is at the viewport's bottom, where the list stands.
        public var atBottom: Bool
        /// The height of all the rows, as the list has laid them out so far.
        public var content: CGFloat
        /// How many updates the list has applied, so a frame in which one lands is told from one in which none did.
        public var updates: Int

        public init(
            time: CFTimeInterval, rows: [AnyHashable: ClosedRange<CGFloat>], top: CGFloat, bottom: CGFloat,
            scrolling: Bool, trailing: CGFloat = 0, presented: CGFloat? = nil, glided: CGFloat = 0, atBottom: Bool,
            content: CGFloat, updates: Int
        ) {
            self.time = time
            self.rows = rows
            self.top = top
            self.bottom = bottom
            self.scrolling = scrolling
            self.trailing = trailing
            self.presented = presented
            self.glided = glided
            self.atBottom = atBottom
            self.content = content
            self.updates = updates
        }

        /// How far a row's bottom is drawn above the viewport's bottom, or nil when it is not visible.
        public func rise(of key: AnyHashable) -> CGFloat? {
            rows[key].map { bottom - $0.upperBound }
        }

        /// How far a row's bottom sits above the viewport's bottom where the list stands, its glide done.
        public func standingRise(of key: AnyHashable) -> CGFloat? {
            rise(of: key).map { $0 - trailing }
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
