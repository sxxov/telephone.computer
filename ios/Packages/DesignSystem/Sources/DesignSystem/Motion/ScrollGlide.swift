import SwiftUI
import UIKit

/// ScrollGlide is the one motion a scroll view makes by itself (RFC 6.4): it moves the view's offset to a target on
/// the glide spring (C150). The render server runs it, so a busy main thread does not stall it. A glide that starts
/// while another runs adds to it, so the view glides until the last ends. The view takes touches as it glides, and a
/// drag catches the glides where they are drawn, as it catches a fling. The view's owner stays the one writer of its
/// offset: it asks for each glide, and catches them as its drag begins.
@MainActor
public final class ScrollGlide {
    private var glides: [Glide] = []
    private var started = 0

    public init() {}

    /// Puts the view's offset at `start`, then glides it to `end`.
    public func glide(_ view: UIScrollView, from start: CGFloat, to end: CGFloat) {
        guard abs(end - start) > 0.5 else { return }
        view.contentOffset.y = start
        started += 1
        let id = started
        let before = Set(view.layer.animationKeys() ?? [])
        let spring = Tokens.Motion.spatialGlide
        UIView.animate(springDuration: spring.duration, bounce: spring.bounce, options: .allowUserInteraction) {
            view.contentOffset.y = end
        } completion: { [weak self] _ in
            self?.glides.removeAll { $0.id == id }
        }
        let keys = (view.layer.animationKeys() ?? []).filter { !before.contains($0) }
        glides.append(Glide(id: id, began: CACurrentMediaTime(), distance: start - end, keys: keys))
    }

    /// How far the drawn offset trails where the view stands, at a moment: what the glides have still to travel on
    /// their spring. Zero at rest.
    public func trailing(at time: CFTimeInterval) -> CGFloat {
        let spring = Tokens.Motion.spatialGlide
        return glides.reduce(0) { sum, glide in
            sum + glide.distance * (1 - spring.value(target: 1, time: max(0, time - glide.began)))
        }
    }

    /// Stops the glides where they are drawn, so a drag that begins moves the content from there. It does nothing at
    /// rest.
    public func catchGlides(_ view: UIScrollView) {
        guard !glides.isEmpty, let drawn = view.layer.presentation()?.bounds.minY else { return }
        for key in glides.flatMap(\.keys) {
            view.layer.removeAnimation(forKey: key)
        }
        glides = []
        view.contentOffset.y = drawn
    }
}

/// Glide is one glide under way: when it began, how far it had to travel (from where it started less where it ends),
/// and its animations on the view's layer.
private struct Glide {
    let id: Int
    let began: CFTimeInterval
    let distance: CGFloat
    let keys: [String]
}
