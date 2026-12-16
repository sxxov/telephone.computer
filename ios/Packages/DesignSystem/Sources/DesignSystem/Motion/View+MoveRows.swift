import SwiftUI

extension View {
    /// Moves a list's rows on the spatial spring whenever order changes, so a row that moves, arrives or leaves slides
    /// to its place, as WhatsApp's list does (C150). A SwiftUI List applies a change to its rows without motion unless
    /// the change carries an animation, which only this folder may give it (RFC 6.4). order is what the rows are in,
    /// such as their keys, so a row that only changes its content redraws in place.
    public func moveRows(by order: some Equatable) -> some View {
        modifier(RowMotion(order: order))
    }
}

/// With Reduce Motion on, rows take their new places at once: a slide across the list is the motion it asks to drop.
private struct RowMotion<Order: Equatable>: ViewModifier {
    let order: Order
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        content.animation(reduceMotion ? nil : .spring(Tokens.Motion.spatialDefault), value: order)
    }
}
