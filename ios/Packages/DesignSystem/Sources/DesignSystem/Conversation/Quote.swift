import CoreClient
import SwiftUI

/// Quote is a quoted message (CH-5): a bar at its leading edge and the sender, or You for the person's own, and a line
/// of what they said (SummaryLine), on a fill one step from what it sits in. A reply's quote in its bubble, the reply
/// strip's and a real reply in the suggestions are all this. Each of its two lines keeps its height with no words, so a
/// quote of a message the phone does not hold yet is as tall as the quote that replaces it.
public struct Quote: View {
    /// What the quote sits in, which decides its colours.
    public enum Surface: Sendable {
        /// An incoming bubble, a suggestion group or the reply sheet: the reply step, lighter than the bubble.
        case bubble
        /// The person's own bubble: its ink, faint.
        case mine
        /// Liquid Glass, as the reply strip is: no fill of its own.
        case glass
    }

    /// The quoted message's line, or nil while the phone does not hold the message.
    private let summary: MessageSummary?
    private let surface: Surface

    /// summary is the quoted message in one line, as the core composes it.
    public init(_ summary: MessageSummary, on surface: Surface) {
        self.summary = summary
        self.surface = surface
    }

    /// A reply's quote as the core sends it, or nil for Empty, which shows none. Unknown, a reply to a message the
    /// phone does not hold yet, is the quote with no words, so the message's arrival fills it in place.
    init?(_ quote: TimelineRow.Quote, on surface: Surface) {
        switch quote {
        case .message(let message): summary = message.summary
        case .unknown: summary = nil
        case .empty: return nil
        }
        self.surface = surface
    }

    public var body: some View {
        HStack(spacing: 0) {
            Rectangle()
                .fill(surface == .mine ? .textOnMineSecondary : .textSecondary)
                .frame(width: Tokens.Size.quoteBar)
            VStack(alignment: .leading, spacing: 0) {
                sender
                    .font(Tokens.Typography.captionStrong)
                line
                    .font(Tokens.Typography.caption)
            }
            .lineLimit(1, reservesSpace: true)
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

    /// Who sent the quoted message: You, for the person's own.
    private var sender: Text {
        guard let summary else { return Self.blank }
        return summary.fromMe ? Text("You") : Text(verbatim: summary.senderName)
    }

    @ViewBuilder private var line: some View {
        if let summary {
            SummaryLine(summary)
        } else {
            Self.blank
        }
    }

    /// A line with no words, at a line's height: a no-break space, since an empty text is laid out shorter than a line
    /// even where it reserves one.
    private static var blank: Text { Text(verbatim: "\u{00A0}") }

    private var fill: Color {
        switch surface {
        case .bubble: .surfaceConversationReply
        case .mine: .surfaceConversationQuoteOnMine
        case .glass: .clear
        }
    }
}

#if DEBUG
    struct QuoteBoard: BoardSource {
        var board: Board {
            Board(page: .conversation) {
                Sample("A reply quoting words") {
                    reply(.message(.init(summary: .sample("Lunch at 12?", senderName: "Aisyah Rahman"))))
                }
                Sample("A reply quoting a photo with no caption, as tall") {
                    reply(.message(.init(summary: .sample("", senderName: "Aisyah Rahman", kind: .photo))))
                }
                Sample("A reply to a message not on this phone yet: the quote at its height, with no words") {
                    reply(.unknown)
                }
                Sample("Quotes of a voice note, a document, and the person's own sticker") {
                    VStack(spacing: 0) {
                        Bubble(
                            .sample("Got it") {
                                $0.quote = .message(
                                    .init(summary: .sample("", fromMe: true, kind: .voice, durationMs: 7_000)))
                            }, time: "13:01")
                        Bubble(
                            .sample("Thanks, reading it now", fromMe: true) {
                                $0.quote = .message(
                                    .init(
                                        summary: .sample(
                                            "Quarterly report.pdf", senderName: "Wei Jie", kind: .document)))
                            }, time: "13:02")
                        Bubble(
                            .sample("😂") {
                                $0.quote = .message(.init(summary: .sample("", fromMe: true, kind: .sticker)))
                            }, time: "13:03")
                    }
                    .padding(.horizontal, Tokens.Layout.screenMarginList)
                }
            }
        }

        /// The same reply under each kind of quote, so their images are the same height.
        private func reply(_ quote: TimelineRow.Quote) -> some View {
            Bubble(.sample("Sounds good", fromMe: true) { $0.quote = quote }, time: "12:10")
                .padding(.horizontal, Tokens.Layout.screenMarginList)
        }
    }

    #Preview("Quote") { QuoteBoard() }
#endif
