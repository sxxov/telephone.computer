import SwiftUI

extension View {
    /// Moves a list's rows on the spatial spring whenever order changes, so a row that moves, arrives or leaves slides
    /// to its place, as WhatsApp's list does (C150). A SwiftUI List applies a change to its rows without motion unless
    /// the change carries an animation, which only this folder may give it (RFC 6.4). order is what the rows are in,
    /// such as their keys, so a row that only changes its content redraws in place.
    public func moveRows(by order: some Equatable) -> some View {
        animation(.spring(Tokens.Motion.spatialDefault), value: order)
    }
}
