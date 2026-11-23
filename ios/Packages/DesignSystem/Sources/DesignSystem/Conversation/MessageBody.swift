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
    @Environment(\.dynamicTypeSize) private var textSize

    var body: some View {
        BubbleColumn(fills: fills) {
            if !row.senderName.isEmpty {
                Text(row.senderName)
                    .font(Tokens.Typography.captionStrong)
                    .foregroundStyle(row.fromMe ? .textOnMineSecondary : .textSecondary)
                    .lineLimit(1)
            }
            if let quote = Quote(row.quote, on: row.fromMe ? .mine : .bubble) {
                quote
                    .padding(.top, row.senderName.isEmpty ? 0 : Tokens.Layout.bubbleNameToQuote)
                    .padding(.bottom, Tokens.Layout.bubbleQuoteToText)
            }
            if let lines {
                ClampedWords {
                    wordsText(Text("\(words)\(metaRoom)"))
                    wordsText(words).lineLimit(lines).hidden()
                    wordsText(words).hidden()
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
            .accessibilityLabel(row.deleted ? .makeDeletedNotice(fromMe: row.fromMe) : Text(verbatim: row.text))
    }

    private var words: Text {
        guard row.deleted else { return Text(verbatim: row.text) }
        return .makeDeletedLine(fromMe: row.fromMe)
            .foregroundStyle(row.fromMe ? .textOnMineSecondary : .textSecondary)
    }

    /// The meta's room at the words' end: two en spaces apart from them, then the runs the meta draws, the status's
    /// first, so the room ends in the time: a text's lines are measured without the spaces they end in, which would
    /// leave the mark over the words. The line may break only before the runs, never inside them, so the room is whole
    /// on the last line, where the meta sits.
    private var metaRoom: Text {
        Text("\u{2002}\u{2002}\(editedRoom)\(statusRoom)\(metaText)")
            .font(Tokens.Typography.micro)
            .foregroundStyle(.clear)
    }

    /// Whether Edited takes a line of its own above the time: at the accessibility text sizes, where Edited, the time
    /// and the mark on one line are wider than the widest bubble's words.
    private var editedApart: Bool {
        row.edited && textSize.isAccessibilitySize
    }

    /// Edited's room on its own line, ending the line before the rest of the meta's room.
    private var editedRoom: Text {
        editedApart ? Text("Edited\n") : Text(verbatim: "")
    }

    /// The time, and Edited before it unless it is apart, joined by no-break spaces.
    private var label: String {
        (row.edited && !editedApart ? "Edited \(time)" : time).replacing(" ", with: "\u{00A0}")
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
        VStack(alignment: .trailing, spacing: 0) {
            if editedApart {
                Text("Edited")
            }
            metaLine
        }
        .font(Tokens.Typography.micro)
        .foregroundStyle(row.fromMe ? .textOnMineSecondary : .textSecondary)
        .fixedSize()
    }

    /// The meta's last line: the memory mark, the time and the person's own status.
    private var metaLine: some View {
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
    }
}

/// A bubble's column: as wide as its widest line, given the room its row leaves, and each part offered that width,
/// so a quote spans the bubble while the words keep their own wrap. A part counts at its own width, as Android's
/// column counts its intrinsic one: the lesser of its width in the room and its width offered none, so a quote, which
/// fills what it is offered, counts at its words' width, and a short reply's bubble hugs its words. A column that fills
/// takes the whole room, as in a suggestion group and the reply sheet.
struct BubbleColumn: Layout {
    var fills = false

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let own =
            subviews.map {
                min(
                    $0.sizeThatFits(ProposedViewSize(width: proposal.width, height: nil)).width,
                    $0.sizeThatFits(.unspecified).width)
            }
            .max() ?? 0
        let width = fills ? proposal.width ?? own : own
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

/// Words held to a number of lines. Its parts: the words with the meta's room after them, as drawn; then, hidden, the
/// words alone at the limit, the words alone with no limit, and the meta's room alone. Whether the limit cuts the words
/// is the words' own question, so the room never decides it: a message whose words end flush on the last line is whole,
/// its room, and so its meta, on a line of its own, as a bubble's is. Uncut, the words and their room take their own
/// height. Cut, they are offered the height of the words at the limit, which ends their last line in an ellipsis in the
/// words' own colour, and the room's own line follows, for the meta to sit on. SwiftUI tells a layout nothing of a
/// text's lines, so the hidden copies, the same runs in the same fonts, are how it learns whether the words were cut.
struct ClampedWords: Layout {
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let offer = ProposedViewSize(width: proposal.width, height: nil)
        guard let limited = cut(offer, subviews) else { return subviews[0].sizeThatFits(offer) }
        let room = subviews[3].sizeThatFits(offer)
        return CGSize(width: max(limited.width, room.width), height: limited.height + room.height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let offer = ProposedViewSize(width: bounds.width, height: nil)
        let limited = cut(offer, subviews)
        let drawn = ProposedViewSize(width: bounds.width, height: limited.map { $0.height + Self.tolerance })
        subviews[0].place(at: bounds.origin, proposal: drawn)
        subviews[1].place(at: bounds.origin, proposal: offer)
        subviews[2].place(at: bounds.origin, proposal: offer)
        subviews[3].place(at: CGPoint(x: bounds.minX, y: bounds.minY + (limited?.height ?? 0)), proposal: offer)
    }

    /// The words' size at the limit, if the limit cuts them; nil if they are whole within it.
    private func cut(_ offer: ProposedViewSize, _ subviews: Subviews) -> CGSize? {
        let limited = subviews[1].sizeThatFits(offer)
        return subviews[2].sizeThatFits(offer).height > limited.height + Self.tolerance ? limited : nil
    }

    /// Less than a line's difference, which a text's height can carry from rounding.
    private static let tolerance: CGFloat = 0.5
}
