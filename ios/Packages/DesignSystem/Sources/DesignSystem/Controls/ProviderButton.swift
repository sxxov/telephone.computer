import SwiftUI

/// ProviderButton is "Continue with <provider>": the secondary action's clear glass with the provider's own mark before
/// its words (C137), as wide as the screen's margins allow. The mark is the provider's artwork, which keeps its colours
/// in both appearances, as the network badges do.
public struct ProviderButton: View {
    /// Whose mark the button carries.
    public enum Provider: Sendable {
        case google

        fileprivate var mark: String {
            switch self {
            case .google: "GoogleMark"
            }
        }
    }

    private let provider: Provider
    private let title: String
    private let action: () -> Void
    @ScaledMetric(relativeTo: Tokens.TextStyle.button) private var markSize = Tokens.Size.iconStandalone

    public init(_ title: String, provider: Provider, action: @escaping () -> Void) {
        self.title = title
        self.provider = provider
        self.action = action
    }

    public var body: some View {
        Button(action: action) {
            HStack(spacing: Tokens.Space.x2) {
                Image(provider.mark, bundle: .module)
                    .resizable()
                    .scaledToFit()
                    .frame(width: markSize, height: markSize)
                    .accessibilityHidden(true)
                Text(title)
                    .font(Tokens.Typography.button)
                    .labelInk(.textPrimary)
            }
            .frame(maxWidth: .infinity)
        }
        .buttonStyle(.glass)
        .controlSize(.large)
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
                Sample("Disabled while a sign-in runs") {
                    ProviderButton("Continue with Google", provider: .google) {}
                        .disabled(true)
                        .padding(.horizontal, Tokens.Layout.actionArea)
                }
            }
        }
    }

    #Preview("ProviderButton") { ProviderButtonBoard() }
#endif
