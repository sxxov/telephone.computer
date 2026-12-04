import CoreGraphics

/// One drag of the reply sheet's head, split between the sheet and its options (SU-3): down, the sheet gives up height
/// until its small size, and the options' scroll takes the rest; up, the sheet takes it all back, as far as its layout
/// lets it. A drag that ends past both, and `Layout.sheetCollapseDrag` down in all, collapses the sheet. height is the
/// options' height, Ask's included, as the drag began, and small the least the drag leaves.
struct SheetDrag {
    let height: CGFloat
    let small: CGFloat

    /// The options' height after a drag by distance points (down is positive), and the rest, which scrolls them back.
    func split(_ distance: CGFloat) -> (height: CGFloat, rest: CGFloat) {
        let taken = min(distance, max(0, height - small))
        return (height - taken, distance - taken)
    }

    /// Whether a drag that ends at distance points (down is positive) collapses the sheet, its options scrolled offset
    /// points as it began: past what the sheet gives up and the scroll back takes, and the collapse distance in all.
    func collapses(_ distance: CGFloat, scrolled offset: CGFloat) -> Bool {
        distance > max(0, height - small) + max(0, offset) && distance >= Tokens.Layout.sheetCollapseDrag
    }
}
