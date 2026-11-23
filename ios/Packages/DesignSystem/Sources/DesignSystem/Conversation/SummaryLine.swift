import CoreClient
import SwiftUI

/// SummaryLine is a message in one run of text, as the core's MessageSummary carries it and as WhatsApp writes it in
/// the chat list's preview and a reply's quote (C150): a media message's glyph before its caption, or before the app's
/// word for its kind where it has none; a voice note's length; and for a message deleted for everyone, the notice in
/// its place. preview writes it as the chat list's preview does: the sender's name first, where the core names one,
/// and before the person's own message the room its status mark takes (MessageStatusMark.room), which the caller
/// draws the mark over, so a second line wraps to the leading edge. The glyphs are in the text, so a line of media is
/// as tall as a line of words; the caller sets its font and ink, and lines, which it always takes, ending the last in
/// an ellipsis. A voice note's length is the line's news, so where the whole line overflows its lines, it is the glyph
/// and the length.
public struct SummaryLine: View {
    private let summary: MessageSummary
    private let preview: Bool
    private let lines: Int
    @Environment(\.layoutDirection) private var direction

    public init(_ summary: MessageSummary, preview: Bool = false, lines: Int = 1) {
        self.summary = summary
        self.preview = preview
        self.lines = lines
    }

    public var body: some View {
        Group {
            if summary.mediaKind == .voice && !summary.deleted {
                WithinLines {
                    Text(verbatim: " ").hidden()
                    ViewThatFits(in: .vertical) {
                        makeLine(words).lineLimit(nil)
                        makeLine(Text(verbatim: length))
                    }
                }
            } else {
                makeLine(words)
            }
        }
        .lineLimit(lines, reservesSpace: true)
        // At the default scale a tall glyph (a document's) stands past the line and makes it taller than words alone.
        .imageScale(.small)
    }

    /// The line with words after its glyph, and in a preview the sender's name, or the status mark's room, first. The
    /// room opens with the layout's direction mark: a paragraph takes the direction of its first strong letter, so
    /// without it the person's own Hebrew in a left-to-right layout would set the room at the right, away from the
    /// mark, which the caller draws at the leading edge. Android's Text takes the layout's direction already.
    private func makeLine(_ words: Text) -> Text {
        let content = makeContent(words)
        guard preview else { return content }
        let named = summary.senderName.isEmpty ? content : Text("\(Text(verbatim: summary.senderName)): \(content)")
        guard summary.fromMe else { return named }
        let mark = Text(verbatim: direction == .rightToLeft ? "\u{200F}" : "\u{200E}")
        return Text("\(mark)\(MessageStatusMark.room)\(named)")
    }

    private func makeContent(_ words: Text) -> Text {
        if summary.deleted {
            return .makeDeletedLine(fromMe: summary.fromMe)
        }
        guard let glyph = Self.pickGlyph(summary.mediaKind) else {
            return Text(verbatim: summary.text)
        }
        return Text("\(Image(systemName: glyph)) \(words)")
    }

    /// A voice note's length as the source writes it, minutes and two-digit seconds ("0:07").
    private var length: String {
        Duration.milliseconds(summary.durationMs).formatted(.time(pattern: .minuteSecond))
    }

    /// The caption, file name or contact's name the core sends, or with none, the kind's word. A voice note has no
    /// caption: its word and its length.
    private var words: Text {
        if summary.mediaKind != .voice && !summary.text.isEmpty {
            return Text(verbatim: summary.text)
        }
        return switch summary.mediaKind {
        case .noMediaKind: Text(verbatim: summary.text)
        case .photo: Text("Photo")
        case .video: Text("Video")
        case .voice: Text("Voice message (\(length))")
        case .audio: Text("Audio")
        case .document: Text("Document")
        case .sticker: Text("Sticker")
        case .gif: Text("GIF")
        case .contact: Text("Contact")
        case .location: Text("Location")
        }
    }

    /// The kind's glyph, or none for text alone.
    private static func pickGlyph(_ kind: MediaKind) -> String? {
        switch kind {
        case .noMediaKind: nil
        case .photo: "camera.fill"
        case .video: "video.fill"
        case .voice: "mic.fill"
        case .audio: "headphones"
        case .document: "doc.fill"
        case .sticker: "face.smiling.inverse"
        case .gif: "play.rectangle.fill"
        case .contact: "person.fill"
        case .location: "mappin"
        }
    }
}

/// A voice note's line held to its lines. Its parts: a hidden space, as tall as the lines it reserves, and the choice
/// between the whole line, with no limit, and the glyph and the length. The choice is offered the lines' height, so the
/// whole line is drawn where it fits there, as Android's tests the whole line against its lines; and the line is as
/// tall as its lines, whichever it draws.
private struct WithinLines: Layout {
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let height = measureLinesHeight(proposal, subviews)
        let chosen = subviews[1].sizeThatFits(ProposedViewSize(width: proposal.width, height: height + Self.tolerance))
        return CGSize(width: chosen.width, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let height = measureLinesHeight(proposal, subviews)
        subviews[0].place(at: bounds.origin, proposal: ProposedViewSize(width: bounds.width, height: nil))
        subviews[1].place(
            at: bounds.origin, proposal: ProposedViewSize(width: bounds.width, height: height + Self.tolerance))
    }

    private func measureLinesHeight(_ proposal: ProposedViewSize, _ subviews: Subviews) -> CGFloat {
        subviews[0].sizeThatFits(ProposedViewSize(width: proposal.width, height: nil)).height
    }

    /// Less than a line's difference, which a text's height can carry from rounding.
    private static let tolerance: CGFloat = 0.5
}

extension Text {
    /// The notice a message deleted for everyone shows in place of its words: "You deleted this message" for the
    /// person's own.
    static func makeDeletedNotice(fromMe: Bool) -> Text {
        fromMe ? Text("You deleted this message") : Text("This message was deleted")
    }

    /// The notice after its glyph, in italics, as the bubble, the preview and a quote write it.
    static func makeDeletedLine(fromMe: Bool) -> Text {
        Text("\(Image(systemName: "nosign")) \(makeDeletedNotice(fromMe: fromMe))").italic()
    }
}

extension MessageSummary {
    /// A message in one line, as the boards' quotes and previews build theirs: of text alone unless a kind is given.
    nonisolated static func makeSample(
        _ text: String, senderName: String = "", fromMe: Bool = false, kind: MediaKind = .noMediaKind,
        durationMs: UInt32 = 0, deleted: Bool = false
    ) -> MessageSummary {
        MessageSummary(
            senderName: senderName, fromMe: fromMe, text: text, mediaKind: kind, durationMs: durationMs,
            deleted: deleted)
    }
}

#if DEBUG
    struct SummaryLineBoard: BoardSource {
        var board: Board {
            Board(page: .screen) {
                Sample("Each kind with no caption: its glyph and its word") {
                    lines(
                        MediaKind.allCases.filter { $0 != .noMediaKind && $0 != .voice }.map {
                            .makeSample("", kind: $0)
                        })
                }
                Sample("A caption, a file name and a contact's name in place of the word; a voice note's length") {
                    lines([
                        .makeSample("look at this view", kind: .photo),
                        .makeSample("Quarterly report.pdf", kind: .document),
                        .makeSample("Aisyah Rahman", kind: .contact),
                        .makeSample("", kind: .voice, durationMs: 7_000),
                        .makeSample("", kind: .voice, durationMs: 192_000),
                    ])
                }
                Sample("Deleted for everyone: someone's, and the person's own") {
                    lines([.makeSample("", deleted: true), .makeSample("", fromMe: true, deleted: true)])
                }
                Sample("In a group, after the sender's name; words alone, where the core names no sender") {
                    lines(
                        [
                            .makeSample("", senderName: "Mum", kind: .photo),
                            .makeSample("Dinner at 7, don't be late", senderName: "Mum"),
                            .makeSample("Dinner at 7, don't be late"),
                        ], preview: true)
                }
            }
        }

        /// Lines in the chat list's preview type, one under another.
        private func lines(_ summaries: [MessageSummary], preview: Bool = false) -> some View {
            VStack(alignment: .leading, spacing: Tokens.Space.x2) {
                ForEach(summaries, id: \.self) { SummaryLine($0, preview: preview) }
            }
            .font(Tokens.Typography.supporting)
            .foregroundStyle(.textSecondary)
            .padding(.horizontal, Tokens.Layout.screenMarginList)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    #Preview("SummaryLine") { SummaryLineBoard() }
#endif
