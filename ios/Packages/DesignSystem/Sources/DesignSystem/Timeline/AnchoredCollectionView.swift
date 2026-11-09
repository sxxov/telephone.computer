import UIKit

/// AnchoredCollectionView keeps its rows' place above its bottom edge when its height changes, as when the keyboard
/// or the reply sheet raises the composer, so the newest rows rise with them in the same animation. While pinned, it
/// stays at the bottom through every layout pass, however the rows there settle their size, but for what its glides
/// have still to travel.
final class AnchoredCollectionView: UICollectionView {
    /// The list stays at the bottom; the coordinator sets it, and the user's drag clears it.
    var pinned = false
    /// The list's glides, which move it to the bottom frame by frame.
    var glide: ScrollGlide?
    /// The coordinator lays the rows out at the bottom itself, where its glides have yet to take it.
    var settling = false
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
            contentOffset.y = min(max(edge - bounds.height, -adjustedContentInset.top), bottomOffset)
            held = (edge, contentOffset.y)
        }
        height = bounds.height
        super.layoutSubviews()
        let target = bottomOffset + (settling ? 0 : glide?.trailing ?? 0)
        if pinned, !isTracking, !isDecelerating, abs(contentOffset.y - target) > 0.5 {
            contentOffset.y = target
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
}

extension UIScrollView {
    /// The offset at which the content's end meets the viewport's bottom, above the bottom inset: where a list at
    /// the bottom stands. Content shorter than the viewport stands at the top.
    public var bottomOffset: CGFloat {
        max(-adjustedContentInset.top, contentSize.height - bounds.height + adjustedContentInset.bottom)
    }
}
