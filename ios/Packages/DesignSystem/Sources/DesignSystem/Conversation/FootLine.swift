import SwiftUI

/// FootLine says, in the composer's place, why a conversation has no composer, as the source draws its read-only line:
/// a bar the width of the screen, so the words keep the most room per line, filling down behind the home indicator as
/// a bar does. It is at least as tall as the composer with its bottom inset, from the same sizes, so the timeline's
/// bottom edge stays where it was when the composer gives way to it.
public struct FootLine: View {
    private let words: String
    @StandaloneHit private var hit

    public init(_ words: String) {
        self.words = words
    }

    public var body: some View {
        Text(words)
            .font(Tokens.Typography.supporting)
            .foregroundStyle(.textSecondary)
            .multilineTextAlignment(.center)
            .padding(.horizontal, Tokens.Layout.screenMarginList)
            .padding(.vertical, Tokens.Space.x3)
            .frame(maxWidth: .infinity, minHeight: hit + Composer.bottomInset)
            .background(.surfaceBarConversation, ignoresSafeAreaEdges: .bottom)
    }
}

#if DEBUG
    struct FootLineBoard: BoardSource {
        var board: Board {
            Board(page: .conversation) {
                Sample("A chat the source takes no message in") {
                    FootLine("You can't send messages to this chat.")
                }
            }
        }
    }

    #Preview("FootLine") { FootLineBoard() }
#endif
