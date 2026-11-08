import Observation
import QuartzCore
import UIKit

/// FramePacer counts the frames the app drew late, from a display link's timestamps, because XCTest's hitch metrics
/// record nothing on the Simulator. A frame is a hitch when it starts more than half a frame after the moment the link
/// expected it; how late it starts is its hitch time. It publishes its count once a second, so that drawing the count
/// does not add a frame of its own.
@Observable
final class FramePacer: NSObject {
    private(set) var summary = "hitches 0 late 0 frames 0"

    @ObservationIgnored private var frames = 0
    @ObservationIgnored private var hitches = 0
    @ObservationIgnored private var late: CFTimeInterval = 0
    @ObservationIgnored private var expected: CFTimeInterval = 0
    @ObservationIgnored private var published: CFTimeInterval = 0
    @ObservationIgnored private var link: CADisplayLink?

    func start() {
        guard link == nil else { return }
        let link = CADisplayLink(target: self, selector: #selector(tick))
        link.preferredFrameRateRange = CAFrameRateRange(minimum: 60, maximum: 120, preferred: 120)
        link.add(to: .main, forMode: .common)
        self.link = link
    }

    @objc private func tick(_ link: CADisplayLink) {
        let period = link.targetTimestamp - link.timestamp
        if expected > 0, link.timestamp - expected > period / 2 {
            hitches += 1
            late += link.timestamp - expected
        }
        frames += 1
        expected = link.targetTimestamp
        if link.timestamp - published >= 1 {
            published = link.timestamp
            summary = "hitches \(hitches) late \(Int((late * 1000).rounded())) frames \(frames)"
        }
    }
}
