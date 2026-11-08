import CoreClient
import SwiftUI

/// MessageStatusMark is the mark beside the time of the person's own message, as WhatsApp draws it (CH-4): a clock
/// while it is on its way, one tick once the network has it, two once it reached the recipient, and two at full
/// strength once read. A read message is told apart by strength, not by a hue (C135). A failed send is a red mark.
/// The core decides the status; this is its one drawing, in the bubble and in the chat row's preview alike.
public struct MessageStatusMark: View {
    /// What the mark sits on, which decides its colours and its size.
    public enum Surface: Sendable {
        /// The person's own bubble, beside its time.
        case mine
        /// A page, beside a chat row's preview.
        case page
    }

    private let status: MessageStatus
    private let surface: Surface
    @ScaledMetric(relativeTo: .caption2) private var microEm: CGFloat = 11
    @ScaledMetric(relativeTo: .subheadline) private var supportingEm: CGFloat = 15

    public init(_ status: MessageStatus, on surface: Surface) {
        self.status = status
        self.surface = surface
    }

    public var body: some View {
        Self.room
            .font(font)
            .hidden()
            .overlay(alignment: surface == .mine ? .trailing : .leading) { glyph }
            .accessibilityElement()
            .accessibilityLabel(label)
    }

    /// The room the mark takes in a line of text, as a run of spaces: one and a half ems for the double tick, the
    /// widest mark, and a thin space between it and the words: after the time in a bubble, before the preview in a chat
    /// row.
    /// A bubble lays the same run invisibly after its words, so the time and the mark never cover them. A line breaks
    /// before none of these spaces, and the word joiner keeps the last from hanging off the line unmeasured.
    static let room = Text(verbatim: "\u{2009}\u{2003}\u{2002}\u{2060}")

    private var font: Font {
        switch surface {
        case .mine: Tokens.Typography.micro
        case .page: Tokens.Typography.supporting
        }
    }

    private var emSize: CGFloat {
        switch surface {
        case .mine: microEm
        case .page: supportingEm
        }
    }

    @ViewBuilder private var glyph: some View {
        switch status {
        case .pending, .waitingNetwork, .unknown:
            Image(systemName: "clock").font(font).foregroundStyle(quiet)
                .frame(width: emSize * 1.5)
        case .sent:
            Ticks(count: 1, emSize: emSize).foregroundStyle(quiet)
        case .delivered:
            Ticks(count: 2, emSize: emSize).foregroundStyle(quiet)
        case .read:
            Ticks(count: 2, emSize: emSize).foregroundStyle(strong)
        case .failedRetryable, .failedPermanent:
            Image(systemName: "exclamationmark.circle.fill").font(font).foregroundStyle(.statusFailure)
                .frame(width: emSize * 1.5)
        }
    }

    private var quiet: Color {
        surface == .mine ? .textOnMineSecondary : .textSecondary
    }

    private var strong: Color {
        surface == .mine ? .textOnMine : .textPrimary
    }

    private var label: String {
        switch status {
        case .pending, .waitingNetwork, .unknown: "Sending"
        case .sent: "Sent"
        case .delivered: "Delivered"
        case .read: "Read"
        case .failedRetryable, .failedPermanent: "Not sent"
        }
    }
}

/// One tick or two, as strokes an em tall and one and a half wide: the second tick's short arm is hidden behind the
/// first's long one, as WhatsApp's pair is.
struct Ticks: View {
    let count: Int
    let emSize: CGFloat

    var body: some View {
        TickShape(count: count)
            .stroke(style: StrokeStyle(lineWidth: emSize * 0.11, lineCap: .round, lineJoin: .round))
            .frame(width: emSize * 1.5, height: emSize * 0.7)
    }
}

/// The ticks' path in a box one and a half ems wide: each tick a short arm down to the right and a long one up.
struct TickShape: Shape {
    let count: Int

    nonisolated func path(in rect: CGRect) -> Path {
        let unit = rect.width / 1.5
        let height = rect.height
        var path = Path()
        // The single tick sits where the pair's second does, so the mark ends at the same edge whatever its count.
        let last = rect.minX + unit * 0.5
        if count == 2 {
            path.move(to: CGPoint(x: rect.minX + unit * 0.04, y: rect.minY + height * 0.55))
            path.addLine(to: CGPoint(x: rect.minX + unit * 0.3, y: rect.maxY))
            path.addLine(to: CGPoint(x: rect.minX + unit * 0.88, y: rect.minY))
        }
        let start = count == 2 ? CGPoint(x: unit * 0.17, y: height * 0.78) : CGPoint(x: unit * 0.04, y: height * 0.55)
        path.move(to: CGPoint(x: last + start.x, y: rect.minY + start.y))
        path.addLine(to: CGPoint(x: last + unit * 0.3, y: rect.maxY))
        path.addLine(to: CGPoint(x: last + unit * 0.88, y: rect.minY))
        return path
    }
}
