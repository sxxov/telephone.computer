import CoreClient
import SwiftUI

/// ProviderButton is "Continue with <provider>": a flat capsule in the surface's inset grey, with no glass, rim or
/// shadow, and the provider's own mark before its words (C137), as wide as the screen's margins allow. The mark is the
/// provider's artwork, which keeps its colours in both appearances, as the network badges do. It never dims: while a
/// sign-in runs its screen ignores a press, so the provider buttons never turn into one dim and one lit.
public struct ProviderButton: View {
    private let provider: SignInProvider
    private let title: String
    private let action: () -> Void
    @ScaledMetric(relativeTo: Tokens.TextStyle.button) private var markSize = Tokens.Size.iconStandalone

    public init(_ title: String, provider: SignInProvider, action: @escaping () -> Void) {
        self.title = title
        self.provider = provider
        self.action = action
    }

    /// Apple's and the dev provider's marks arrive with their own buttons.
    @ViewBuilder private var mark: some View {
        switch provider {
        case .google:
            Image("GoogleMark", bundle: .module)
                .resizable()
                .scaledToFit()
                .frame(width: markSize, height: markSize)
                .accessibilityHidden(true)
        case .apple, .dev:
            EmptyView()
        }
    }

    public var body: some View {
        Button(action: action) {
            HStack(spacing: Tokens.Space.x2) {
                mark
                Text(title)
                    .font(Tokens.Typography.button)
                    .foregroundStyle(.textPrimary)
            }
            .frame(maxWidth: .infinity)
        }
        .buttonStyle(ProviderButtonStyle())
    }
}

private struct ProviderButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .padding(.vertical, Tokens.Space.x4)
            .padding(.horizontal, Tokens.Space.x5)
            .background(
                RoundedRectangle(cornerRadius: Tokens.Radius.buttonLarge)
                    .fill(configuration.isPressed ? .statePressed : .surfaceScreenInset))
    }
}

#if DEBUG
    struct ProviderButtonBoard: BoardSource {
        var board: Board {
            Board(page: .screen) {
                Sample("Continue with Google") {
                    ProviderButton("Continue with Google", provider: .google) {}
                        .padding(.horizontal, Tokens.Layout.actionArea)
                }
            }
        }
    }

    #Preview("ProviderButton") { ProviderButtonBoard() }
#endif
