import SwiftUI

extension View {
    /// Draws the view as a skeleton while its content is still arriving (C146): the system's placeholder redaction,
    /// which keeps every word's place and size, in the skeleton's ink.
    func skeleton(_ active: Bool) -> some View {
        modifier(Skeleton(active: active))
    }
}

/// Skeleton draws the content's own layout, its words as bars of the skeleton ink.
private struct Skeleton: ViewModifier {
    let active: Bool

    func body(content: Content) -> some View {
        if active {
            content
                .redacted(reason: .placeholder)
                .foregroundStyle(.skeletonInk)
                .accessibilityHidden(true)
        } else {
            content
        }
    }
}
