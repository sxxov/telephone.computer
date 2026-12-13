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
    /// page that fits, or a board's, which nothing covers at its foot, ends at the screen's, safeAreaBottom nil.
    static func findBottom(of screen: CGRect, safeAreaBottom: CGFloat?) -> CGFloat {
        min(screen.maxY, safeAreaBottom ?? screen.maxY)
    }

    /// What an element's height may move by between screenfuls, as the passes that try other text sizes lay the page
    /// out again.
    static let margin: CGFloat = 24
}
