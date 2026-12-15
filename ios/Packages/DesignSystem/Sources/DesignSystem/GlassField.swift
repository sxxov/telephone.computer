import SwiftUI

extension View {
    /// A field the app draws, on Liquid Glass (R-3): the body's type, inset from the field's shape, at least as tall
    /// as a standalone button beside it, so every field reads as the composer's does.
    public func glassField() -> some View {
        modifier(GlassField())
    }
}

private struct GlassField: ViewModifier {
    @StandaloneHit private var hit
    @FieldShape private var fieldShape

    func body(content: Content) -> some View {
        content
            .font(Tokens.Typography.body)
            .foregroundStyle(.textPrimary)
            .padding(.horizontal, Tokens.Space.x4)
            .padding(.vertical, Tokens.Space.x2)
            .frame(minHeight: hit)
            .glassEffect(.regular.interactive(), in: fieldShape)
    }
}
