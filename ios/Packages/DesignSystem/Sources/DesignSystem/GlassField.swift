import SwiftUI

extension View {
    /// A field the app draws, on Liquid Glass (R-3): the body's type, inset from the field's shape, at least as tall
    /// as a standalone button beside it, so every field reads as the composer's does. A field whose value was refused
    /// is outlined in the failure colour, with the reason under it.
    public func glassField(failed: Bool = false) -> some View {
        modifier(GlassField(failed: failed))
    }
}

private struct GlassField: ViewModifier {
    let failed: Bool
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
            .overlay {
                if failed {
                    fieldShape.strokeBorder(.statusFailure)
                }
            }
    }
}
