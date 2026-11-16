import CoreClient
import SwiftUI

/// ReplyStrip stands above the composer while the person replies to a message (SU-3): the quote, the count of
/// suggested replies when there are any, which reopens the reply sheet, and Close, which ends the reply. It is the only
/// reply indicator, on Liquid Glass as every floating control is (R-3), in the shape of the message field.
public struct ReplyStrip: View {
    private let quote: MessageSummary
    private let suggestions: Int
    private let onOpen: () -> Void
    private let onClose: () -> Void
    @StandaloneHit private var hit
    @FieldShape private var fieldShape

    /// quote is the message replied to, in the line the core composes for its row (TimelineRow.summary), and
    /// suggestions how many suggested replies it has: 0 shows no count.
    public init(
        quote: MessageSummary, suggestions: Int = 0, onOpen: @escaping () -> Void,
        onClose: @escaping () -> Void
    ) {
        self.quote = quote
        self.suggestions = suggestions
        self.onOpen = onOpen
        self.onClose = onClose
    }

    public var body: some View {
        HStack(spacing: Tokens.Space.x1) {
            Quote(quote, on: .glass)
            if suggestions > 0 {
                Button(action: onOpen) {
                    Label {
                        Text(suggestions, format: .number)
                    } icon: {
                        Image(systemName: "sparkle")
                    }
                    .font(Tokens.Typography.smallButton)
                    .foregroundStyle(.textPrimary)
                    .padding(.horizontal, Tokens.Space.x3)
                    .frame(minHeight: hit)
                    .contentShape(.capsule)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("\(suggestions) suggested replies")
                .standaloneIconButton()
            }
            Button(action: onClose) {
                Image(systemName: "xmark")
                    .font(Tokens.Typography.smallButton)
                    .foregroundStyle(.textSecondary)
                    .frame(width: hit, height: hit)
                    .contentShape(.circle)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Cancel reply")
            .standaloneIconButton()
        }
        .padding(.leading, Tokens.Space.x2)
        .padding(.vertical, Tokens.Space.x1)
        .glassEffect(.regular, in: fieldShape)
        .padding(.horizontal, Tokens.Space.x3)
    }
}

#if DEBUG
    struct ReplyStripBoard: BoardSource {
        var board: Board {
            Board(page: .conversation) {
                Sample("Replying, with three suggestions") {
                    ReplyStrip(
                        quote: .sample("Are we still on for lunch tomorrow?", senderName: "Aisyah Rahman"),
                        suggestions: 3, onOpen: {}, onClose: {})
                }
                Sample("Replying, with none") {
                    ReplyStrip(
                        quote: .sample("I'll be there at 12:15", fromMe: true), onOpen: {}, onClose: {})
                }
                Sample("Replying to a photo with no caption, as tall as replying to words") {
                    ReplyStrip(
                        quote: .sample("", senderName: "Aisyah Rahman", kind: .photo), onOpen: {}, onClose: {})
                }
                Sample("Replying to the person's own voice note") {
                    ReplyStrip(
                        quote: .sample("", fromMe: true, kind: .voice, durationMs: 7_000), suggestions: 2,
                        onOpen: {}, onClose: {})
                }
            }
        }
    }

    #Preview("ReplyStrip") { ReplyStripBoard() }
#endif
