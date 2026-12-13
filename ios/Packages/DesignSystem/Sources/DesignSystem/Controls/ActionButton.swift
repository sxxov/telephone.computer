import SwiftUI

/// ActionButton is a screen's bottom action (R-4): the one primary action, prominent on tinted Liquid Glass in the
/// accent (R-3), or a secondary one beside it on clear glass, as wide as the screen's margins allow.
public struct ActionButton: View {
    /// How prominent the action is.
    public enum Prominence: Sendable {
        /// The screen's one primary action.
        case primary
        /// An action beside it.
        case secondary
        /// An action that loses something.
        case destructive
    }

    private let title: String
    private let prominence: Prominence
    private let action: () -> Void

    public init(_ title: String, prominence: Prominence = .primary, action: @escaping () -> Void) {
        self.title = title
        self.prominence = prominence
        self.action = action
    }

    public var body: some View {
        ActionButtonSurface(prominence: prominence, action: action, label: { Text(title) })
    }
}

/// ActionButtonSurface is the button's glass, tint, ink and size around a label, which an action that waits in place
/// shares (FlowPage's primary).
struct ActionButtonSurface<Label: View>: View {
    let prominence: ActionButton.Prominence
    let action: () -> Void
    @ViewBuilder let label: () -> Label

    var body: some View {
        switch prominence {
        case .primary:
            button(ink: .textOnAccent).buttonStyle(.glassProminent).tint(.accentFill)
        case .secondary:
            button(ink: .textPrimary).buttonStyle(.glass)
        case .destructive:
            button(ink: .textOnDestructive).buttonStyle(.glassProminent).tint(.statusDestructiveFill)
        }
    }

    private func button(ink: Color) -> some View {
        Button(action: action) {
            label()
                .font(Tokens.Typography.button)
                .labelInk(ink)
                .frame(maxWidth: .infinity)
        }
        .controlSize(.large)
    }
}

#if DEBUG
    struct ActionButtonBoard: BoardSource {
        var board: Board {
            Board(page: .screen) {
                Sample("Primary, secondary and destructive") {
                    VStack(spacing: Tokens.Layout.item) {
                        ActionButton("Continue") {}
                        ActionButton("Not now", prominence: .secondary) {}
                        ActionButton("Delete Space", prominence: .destructive) {}
                    }
                    .padding(.horizontal, Tokens.Layout.actionArea)
                }
                Sample("Disabled until a chat is picked") {
                    ActionButton("Continue") {}
                        .disabled(true)
                        .padding(.horizontal, Tokens.Layout.actionArea)
                }
            }
        }
    }

    #Preview("ActionButton") { ActionButtonBoard() }
#endif
