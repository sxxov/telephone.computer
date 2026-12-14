import SwiftUI

/// AuditStrip is a strip down the left edge of a page shown alone for the accessibility audit, left of everything the
/// page draws and hidden from accessibility. The audit drags on it to move the page down, since a sample's own sheet or
/// list takes a drag on the page itself. The page moves where its owner sets it, by each drag's length, not by the
/// drag's scrolling, which overshoots and settles differently from run to run.
struct AuditStrip: View {
    /// Moves the page down by how far a drag went up, in points.
    let move: (CGFloat) -> Void

    var body: some View {
        Color.clear
            .frame(width: Self.width)
            .contentShape(Rectangle())
            .gesture(DragGesture().onEnded { drag in move(-drag.translation.height) })
            .accessibilityHidden(true)
    }

    /// The room left of a sample or a screen's content that spans the page.
    private static let width: CGFloat = 6
}
