import SwiftUI

extension View {
    /// A filled button's label: the ink its fill pairs with (textOnAccent on the accent), or the disabled ink. The
    /// system's own label is white on every tint, which vanishes on the near-white accent in dark.
    func labelInk(_ ink: Color) -> some View {
        modifier(LabelInk(ink: ink))
    }
}

private struct LabelInk: ViewModifier {
    let ink: Color
    @Environment(\.isEnabled) private var isEnabled

    func body(content: Content) -> some View {
        content.foregroundStyle(isEnabled ? ink : .textDisabled)
    }
}
