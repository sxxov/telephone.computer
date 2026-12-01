import CoreGraphics

/// How the audit pages down a page: each drag moves it so two screenfuls overlap by more than its tallest element, so
/// each element is whole in one of them (Tally fails one cut in both). A page of short elements drags as far as
/// `longest`, the drag it took before its elements set it, so its screenfuls, and the findings they show, stay where
/// they were; a tall element shortens the drag to the room it leaves, less `margin`.
nonisolated struct Paging: Equatable {
    /// How far each drag moves the page, in points.
    let drag: CGFloat
    /// How far two screenfuls overlap, in points: the room under the bar less the drag.
    let overlap: CGFloat

    /// room is the screen's height under the bar, tallest the height of the page's tallest element, and longest the
    /// farthest a drag goes. Nil when the tallest element leaves no room to drag: a screenful must move the page.
    init?(room: CGFloat, tallest: CGFloat, longest: CGFloat) {
        let drag = min(longest, room - tallest - Self.margin)
        guard drag > 0 else {
            return nil
        }
        self.drag = drag
        overlap = room - drag
    }

    /// What an element's height may move by between screenfuls, as the passes that try other text sizes lay the page
    /// out again.
    static let margin: CGFloat = 24
}
