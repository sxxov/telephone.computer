import CoreClient
import SwiftUI

/// What a message shows inside its bubble, a suggestion group or the reply sheet: the sender's name, the quote, the
/// words and, at the bottom-right, its meta. The words end with an invisible copy of the meta, so the meta takes the
/// last line's end when it has room and a line of its own when it has not, and the words' first wrap is their final
/// one whatever the status that follows. SwiftUI tells a layout nothing of a text's lines, so the room is in the
/// text, where Android's layout measures the last line; VoiceOver reads the words alone, and the meta once.
struct MessageBody: View {
    let row: TimelineRow
    /// The message's time as the timeline formats it.
    let time: String
    let onMemories: (() -> Void)?
    /// Whether the message fills its container's width, as in a suggestion group and the reply sheet, so its meta
    /// takes the container's trailing edge as a bubble's does.
    var fills = false
    /// The most lines the words take, past which the last ends in an ellipsis and the meta takes a line of its own;
    /// nil for no limit. VoiceOver reads the words whole either way.
    var lines: Int?
    @Environment(\.redactionReasons) private var redaction

    var body: some View {
        BubbleColumn {
            if !row.senderName.isEmpty {
                Text(row.senderName)
                    .font(Tokens.Typography.captionStrong)
                    .foregroundStyle(row.fromMe ? .textOnMineSecondary : .textSecondary)
                    .lineLimit(1)
            }
            if case .message(let quote) = row.quote {
                Quote(quote, on: row.fromMe ? .mine : .bubble)
                    .padding(.top, row.senderName.isEmpty ? 0 : Tokens.Layout.bubbleNameToQuote)
                    .padding(.bottom, Tokens.Layout.bubbleQuoteToText)
            }
            if let lines {
                ClampedWords {
                    wordsText(Text("\(words)\(metaRoom)")).lineLimit(lines)
                    wordsText(Text("\(words)\(metaRoom)")).hidden()
                    metaRoom.hidden()
                }
            } else {
                wordsText(Text("\(words)\(metaRoom)"))
            }
        }
        .frame(maxWidth: fills ? .infinity : nil, alignment: .leading)
        .overlay(alignment: .bottomTrailing) { meta }
        .accessibilityElement(children: .combine)
    }

    /// The words as the message draws them, read as the words alone.
    private func wordsText(_ text: Text) -> some View {
        text
            .font(Tokens.Typography.body)
            .foregroundStyle(row.fromMe ? .textOnMine : .textPrimary)
            .accessibilityLabel(row.deleted ? Text(notice) : Text(verbatim: row.text))
    }

    private var notice: String {
        row.fromMe ? "You deleted this message" : "This message was deleted"
    }

    private var words: Text {
        guard row.deleted else { return Text(verbatim: row.text) }
        return Text("\(Image(systemName: "nosign")) \(notice)")
            .italic()
            .foregroundStyle(row.fromMe ? .textOnMineSecondary : .textSecondary)
    }

    /// The meta's room at the words' end: two en spaces apart from them, then the runs the meta draws, the status's
    /// first, so the room ends in the time: a text's lines are measured without the spaces they end in, which would
    /// leave the mark over the words. The line may break only before the runs, never inside them, so the room is whole
    /// on the last line, where the meta sits.
    private var metaRoom: Text {
        Text("\u{2002}\u{2002}\(statusRoom)\(metaText)")
            .font(Tokens.Typography.micro)
            .foregroundStyle(.clear)
    }

    /// The time, and Edited before it, joined by no-break spaces.
    private var label: String {
        (row.edited ? "Edited \(time)" : time).replacing(" ", with: "\u{00A0}")
    }

    private var memoryGlyph: Text {
        Text("\(Image(systemName: "sparkle"))\u{202F}")
    }

    private var metaText: Text {
        row.memory == .noMemoryMark ? Text(verbatim: label) : Text("\(memoryGlyph)\(label)")
    }

    private var statusRoom: Text {
        row.fromMe ? MessageStatusMark.room : Text(verbatim: "")
    }

    private var meta: some View {
        HStack(spacing: 0) {
            switch row.memory {
            case .noMemoryMark:
                EmptyView()
            case .pending:
                memoryGlyph.hidden()
            case .marked:
                Button {
                    onMemories?()
                } label: {
                    memoryGlyph
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Memories")
            }
            Text(label)
            if row.fromMe {
                // A failed send's mark is beside the bubble, and a skeleton draws none: each keeps the mark's room.
                if row.status.failed || redaction.contains(.placeholder) {
                    MessageStatusMark.room.hidden()
                } else {
                    MessageStatusMark(row.status, on: .mine)
                }
            }
        }
        .font(Tokens.Typography.micro)
        .foregroundStyle(row.fromMe ? .textOnMineSecondary : .textSecondary)
        .fixedSize()
    }
}

/// A bubble's column: as wide as its widest line, given the room its row leaves, and each part offered that width,
/// so a quote spans the bubble while the words keep their own wrap.
struct BubbleColumn: Layout {
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width =
            subviews.map { $0.sizeThatFits(ProposedViewSize(width: proposal.width, height: nil)).width }
            .max() ?? 0
        let height = subviews.map { $0.sizeThatFits(ProposedViewSize(width: width, height: nil)).height }
            .reduce(0, +)
        return CGSize(width: width, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var top = bounds.minY
        for subview in subviews {
            let offer = ProposedViewSize(width: bounds.width, height: nil)
            subview.place(at: CGPoint(x: bounds.minX, y: top), proposal: offer)
            top += subview.sizeThatFits(offer).height
        }
    }
}

/// Words held to a number of lines: the words with the meta's room after them at their limit, then, hidden, the same
/// text with no limit, and the meta's room alone. While the words and the room fit in the lines, the meta sits at the
/// end of their last line; once the limit cuts them, the ellipsis takes the room, so the room's own line follows them,
/// for the meta to sit on. SwiftUI tells a layout nothing of a text's lines, so the hidden copy, the same runs in the
/// same fonts, is how it learns whether the text was cut.
struct ClampedWords: Layout {
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let offer = ProposedViewSize(width: proposal.width, height: nil)
        let words = subviews[0].sizeThatFits(offer)
        guard subviews[1].sizeThatFits(offer).height > words.height + Self.tolerance else { return words }
        let room = subviews[2].sizeThatFits(offer)
        return CGSize(width: max(words.width, room.width), height: words.height + room.height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let offer = ProposedViewSize(width: bounds.width, height: nil)
        let words = subviews[0].sizeThatFits(offer)
        subviews[0].place(at: bounds.origin, proposal: offer)
        subviews[1].place(at: bounds.origin, proposal: offer)
        subviews[2].place(at: CGPoint(x: bounds.minX, y: bounds.minY + words.height), proposal: offer)
    }

    /// Less than a line's difference, which a text's height can carry from rounding.
    private static let tolerance: CGFloat = 0.5
}
