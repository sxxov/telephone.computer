import SwiftUI

/// EmptyState is what a screen shows with nothing in it, or once it stopped: the system's unavailable view, with the
/// same symbol, title, words and one action on both platforms (R-12). It fills its room, centred, and where the room
/// cannot hold it, as at the largest text sizes, it scrolls: held to a room too short for it, the system's view shrinks
/// its text, which then stops growing with Dynamic Type.
public struct EmptyState: View {
    private let symbol: String
    private let title: String
    private let message: String?
    private let action: Callout.Action?

    public init(symbol: String, title: String, message: String? = nil, action: Callout.Action? = nil) {
        self.symbol = symbol
        self.title = title
        self.message = message
        self.action = action
    }

    public var body: some View {
        GeometryReader { room in
            ScrollView {
                unavailable.frame(minHeight: room.size.height)
            }
            .scrollBounceBehavior(.basedOnSize)
        }
    }

    private var unavailable: some View {
        ContentUnavailableView {
            Label(title, systemImage: symbol)
        } description: {
            if let message {
                Text(message)
            }
        } actions: {
            if let action {
                // A screen action's type and size, as ActionButton's and Android's empty state's.
                Button(action: action.run) {
                    Text(action.title)
                        .font(Tokens.Typography.button)
                        .labelInk(.textOnAccent)
                }
                .buttonStyle(.glassProminent)
                .tint(.accentFill)
                .controlSize(.large)
            }
        }
    }
}

#if DEBUG
    struct EmptyStateBoard: BoardSource {
        /// The room a screen gives it, which it fills, centred; a board has no screen to fill.
        private static let screenRoom: CGFloat = 640

        var board: Board {
            Board(page: .screen) {
                Sample("Nothing yet, with the way forward") {
                    EmptyState(
                        symbol: "bubble.left.and.bubble.right", title: "No chats yet",
                        message: "Link WhatsApp, Instagram or Messenger to see your chats here.",
                        action: .init("Link an app") {}
                    )
                    .frame(height: Self.screenRoom)
                }
                Sample("Stopped") {
                    EmptyState(symbol: "exclamationmark.triangle", title: "Chats stopped updating")
                        .frame(height: Self.screenRoom)
                }
            }
        }
    }

    #Preview("EmptyState") { EmptyStateBoard() }
#endif
