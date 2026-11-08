import QuartzCore
import SwiftUI
import UIKit

/// ScrollGlide is the one motion a scroll view makes by itself (RFC 6.4): it moves the view's offset to where it is to
/// stand on the glide spring (C150), frame by frame, so the view lays out what each frame draws, as it does for a
/// fling. A glide that starts while another runs adds to it, as an additive animation does: the view carries on from
/// where it is drawn, at the speed it has, until the last ends. The view's owner stays the one writer of its offset: it
/// asks for each glide, may move the offset between frames (the glides carry on from there), and catches them as a drag
/// begins.
///
/// Each glide starts at the first display frame after it is asked for, and each frame moves the view to where the
/// glides stand at the moment the frame is shown. A glide ends once it has less than a hundredth of a point to go.
@MainActor
public final class ScrollGlide: NSObject {
    private weak var view: UIScrollView?
    private var glides: [Glide] = []
    private var link: CADisplayLink?
    /// Where the view stands, its glides done, and the offset the last frame gave it, so a move its owner makes
    /// between frames moves where it stands too.
    private var standing: CGFloat = 0
    private var given: CGFloat = 0
    /// How far the glides have still to travel, as the last frame left them: where the view is drawn less where it
    /// stands. Zero at rest.
    public private(set) var trailing: CGFloat = 0

    override public init() {
        super.init()
    }

    /// Puts the view's offset at `start`, where it is drawn, and glides it to `end`, where it is to stand.
    public func glide(_ view: UIScrollView, from start: CGFloat, to end: CGFloat) {
        let distance = start - end - trailing
        view.contentOffset.y = start
        given = view.contentOffset.y
        // Less than half a point more to travel: the view stands where its glides take it.
        guard abs(distance) > 0.5 else {
            standing = start - trailing
            return
        }
        self.view = view
        standing = end
        trailing = start - end
        glides.append(Glide(began: nil, distance: distance))
        guard link == nil else { return }
        let link = CADisplayLink(target: self, selector: #selector(frame))
        link.preferredFrameRateRange = CAFrameRateRange(minimum: 60, maximum: 120, preferred: 120)
        link.add(to: .main, forMode: .common)
        self.link = link
    }

    /// How far the glides will still have to travel at a moment: zero at rest. A glide not yet begun begins then.
    public func trailing(at time: CFTimeInterval) -> CGFloat {
        glides.reduce(0) { sum, glide in sum + glide.left(at: time) }
    }

    /// Stops the glides where they are drawn, so a drag that begins moves the content from there. It does nothing at
    /// rest.
    public func catchGlides() {
        stop()
    }

    @objc private func frame(_ link: CADisplayLink) {
        guard let view else { return stop() }
        standing += view.contentOffset.y - given
        for index in glides.indices where glides[index].began == nil {
            glides[index].began = link.timestamp
        }
        glides.removeAll { abs($0.left(at: link.targetTimestamp)) < 0.01 }
        trailing = trailing(at: link.targetTimestamp)
        view.contentOffset.y = standing + trailing
        given = view.contentOffset.y
        if glides.isEmpty { stop() }
    }

    private func stop() {
        glides = []
        trailing = 0
        link?.invalidate()
        link = nil
    }
}

/// Glide is one glide under way: the start of the display frame it began at, once it has, and how far it had to
/// travel (from where it started less where it ends).
private struct Glide {
    var began: CFTimeInterval?
    let distance: CGFloat

    /// How far it has still to travel at a moment, on the glide spring; a glide not yet begun has all its way to go.
    func left(at time: CFTimeInterval) -> CGFloat {
        let spring = Tokens.Motion.spatialGlide
        return distance * (1 - spring.value(target: 1, time: max(0, time - (began ?? time))))
    }
}
