import SwiftUI

extension View {
    /// Draws the view as a skeleton while its content is still arriving (C146): the system's placeholder redaction,
    /// which keeps every word's place and size, in the skeleton's ink.
    func skeleton(_ active: Bool) -> some View {
        modifier(SkeletonModifier(active: active))
    }
}

/// The skeleton modifier: the content's own layout, its words as bars of the skeleton ink.
private struct SkeletonModifier: ViewModifier {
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
