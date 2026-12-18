import CoreGraphics

/// How the audit pages down a page: each drag moves it so two screenfuls overlap by more than its tallest element, so
/// each element is whole in one of them (Tally fails one cut in both). A page of short elements drags `longest`.
/// A tall element shortens the drag to the room it leaves, less `margin`.
nonisolated struct Paging {
    /// How far each drag moves the page, in points.
    let drag: CGFloat
    /// How far two screenfuls overlap, in points: the room between the page's top (findTop) and bottom (findBottom)
    /// less the drag.
    let overlap: CGFloat

    /// room is the screen's height between findTop's top and findBottom's bottom, tallest the height of the page's
    /// tallest element, and longest the farthest a drag goes. Nil when the tallest element leaves no room to drag: a
    /// screenful must move the page.
    init?(room: CGFloat, tallest: CGFloat, longest: CGFloat) {
        let drag = min(longest, room - tallest - Self.margin)
        guard drag > 0 else {
            return nil
        }
        self.drag = drag
        overlap = room - drag
    }

    /// Where the room a screenful shows starts: under the navigation bar where there is one, and, on a page that
    /// scrolls, at the safe area's top, above which the status bar covers what the page draws, so text there counts on
    /// the screenful that shows it whole. A page that fits is audited as it is shown, safeAreaTop nil.
    static func findTop(of screen: CGRect, navigationBottom: CGFloat?, safeAreaTop: CGFloat?) -> CGFloat {
        max(screen.minY, navigationBottom ?? screen.minY, safeAreaTop ?? screen.minY)
    }

    /// Where the room a screenful shows ends: on a screen that scrolls, at the safe area's bottom, below which the
    /// screen's bottom bar covers what the page draws, so text there counts on the screenful that shows it whole. A
    /// page that fits, or a board's, which runs to the screen's foot, ends at the screen's, safeAreaBottom nil.
    static func findBottom(of screen: CGRect, safeAreaBottom: CGFloat?) -> CGFloat {
        min(screen.maxY, safeAreaBottom ?? screen.maxY)
    }

    /// What an element's height may move by between screenfuls, as the passes that try other text sizes lay the page
    /// out again.
    static let margin: CGFloat = 24

    /// The longest drag, from drag down by whole points, that leaves no text's top within `edge` of the screen's top,
    /// tops being where the page's texts start before it, and screenTop the screen's top. Nil when every drag does.
    /// A shorter drag only adds to the overlap, so each element is still whole on a screenful.
    static func findDrag(_ drag: CGFloat, clearing tops: [CGFloat], below screenTop: CGFloat) -> CGFloat? {
        var candidate = drag
        while candidate > 0 {
            if !tops.contains(where: { edge.contains($0 - candidate - screenTop) }) {
                return candidate
            }
            candidate -= 1
        }
        return nil
    }

    /// Where a text's top may not stop, from the screen's top. Xcode's contrast audit does not finish on a text
    /// scrolled out of sight in a sample's own list while its top lies within a point of the screen's top: the
    /// ReplySheet board at the largest text, whose shrunk sheet's third option has its line "From 3 memories · Family"
    /// there, hung on all 9 visits with that top at -0.33 to 0.67 pt, passed on all 21 at -6.33 to -0.67 and 1.67 to
    /// 4.67, and passed at the same stop with that option gone (2026-12-18). The audit cannot tell a text out of sight
    /// from one in sight, so it keeps every text's top off that edge, with half a point to spare beyond what a screen's
    /// whole-point stop may round off.
    static let edge: ClosedRange<CGFloat> = -1...2
}
