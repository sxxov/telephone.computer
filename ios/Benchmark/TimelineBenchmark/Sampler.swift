import QuartzCore
import UIKit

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
        if let frame = reader.readFrame(at: time) {
            meter.judge(frame)
        }
    }
}
