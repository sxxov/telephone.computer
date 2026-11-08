import SwiftUI

/// Quote is a quoted message (CH-5): a bar at its leading edge and the sender and a line of what they said, on a fill
/// one step from what it sits in. A reply's quote in its bubble, the reply strip's and a real reply in the suggestions
/// are all this.
public struct Quote: View {
    /// What is quoted.
    public struct Content: Hashable, Sendable {
        public var sender: String
        public var text: String

        public init(sender: String, text: String) {
            self.sender = sender
            self.text = text
        }
    }

    /// What the quote sits in, which decides its colours.
    public enum Surface: Sendable {
        /// An incoming bubble, a suggestion group or the reply sheet: the reply step, lighter than the bubble.
        case bubble
        /// The person's own bubble: its ink, faint.
        case mine
        /// Liquid Glass, as the reply strip is: no fill of its own.
        case glass
    }

    private let content: Content
    private let surface: Surface

    public init(_ content: Content, on surface: Surface) {
        self.content = content
        self.surface = surface
    }

    public var body: some View {
        HStack(spacing: 0) {
            Rectangle()
                .fill(surface == .mine ? .textOnMineSecondary : .textSecondary)
                .frame(width: Tokens.Size.quoteBar)
            VStack(alignment: .leading, spacing: 0) {
                Text(content.sender)
                    .font(Tokens.Typography.captionStrong)
                Text(content.text)
                    .font(Tokens.Typography.caption)
            }
            .lineLimit(1)
            .foregroundStyle(surface == .mine ? .textOnMine : .textPrimary)
            .padding(.horizontal, Tokens.Space.x2)
            .padding(.vertical, Tokens.Space.x1)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .fixedSize(horizontal: false, vertical: true)
        // The fill names its shape: a bare background fills the container's shape, which in the reply sheet is the
        // panel's, rounding the quote like a sheet.
        .background(fill, in: .rect(cornerRadius: Tokens.Radius.quote))
        .clipShape(.rect(cornerRadius: Tokens.Radius.quote))
        .accessibilityElement(children: .combine)
    }

    private var fill: Color {
        switch surface {
        case .bubble: .surfaceConversationReply
        case .mine: .surfaceConversationQuoteOnMine
        case .glass: .clear
        }
    }
}
