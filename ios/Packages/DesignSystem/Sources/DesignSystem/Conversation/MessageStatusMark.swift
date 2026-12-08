import CoreClient
import SwiftUI
import UIKit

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
    // The ems of Typography.micro's and supporting's text styles, grown with the text from their sizes at the default
    // text size.
    @ScaledMetric(relativeTo: Tokens.TextStyle.micro) private var microEm = MessageStatusMark.measureEm(
        Tokens.UIKitTextStyle.micro)
    @ScaledMetric(relativeTo: Tokens.TextStyle.supporting) private var supportingEm = MessageStatusMark.measureEm(
        Tokens.UIKitTextStyle.supporting)
    // In a bubble, the least room between the time and the mark, grown with the text: the room's spaces narrow against
    // the em as the text grows, which alone would let the mark touch the time at the largest sizes.
    @ScaledMetric(relativeTo: Tokens.TextStyle.micro) private var timeGap = Tokens.Space.x0_5

    public init(_ status: MessageStatus, on surface: Surface) {
        self.status = status
        self.surface = surface
    }

    public var body: some View {
        Self.room
            .font(font)
            .hidden()
            .overlay(alignment: surface == .mine ? .trailing : .leading) {
                glyph.padding(.leading, surface == .mine ? timeGap : 0)
            }
            .accessibilityElement()
            .accessibilityLabel(label)
    }

    /// The room the mark takes in a line of text, as a run of no-break spaces: about one and a half ems for the double
    /// tick, the widest mark, and a narrow space between it and the words: after the time in a bubble, before the
    /// preview in a chat row. A bubble lays the same run invisibly after its words, so the time and the mark never
    /// cover them. No line breaks inside it, or between it and what it touches.
    static let room = Text(verbatim: "\u{202F}\u{2007}\u{2007}\u{00A0}")

    private var font: Font {
        switch surface {
        case .mine: Tokens.Typography.micro
        case .page: Tokens.Typography.supporting
        }
    }

    /// A text style's em at the default text size, as UIKit sets it.
    private static func measureEm(_ style: UIFont.TextStyle) -> CGFloat {
        UIFont.preferredFont(
            forTextStyle: style, compatibleWith: UITraitCollection(preferredContentSizeCategory: .large)
        ).pointSize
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
                .frame(maxWidth: emSize * markWidth)
        case .sent:
            Ticks(count: 1, emSize: emSize).foregroundStyle(quiet)
        case .delivered:
            Ticks(count: 2, emSize: emSize).foregroundStyle(quiet)
        case .read:
            Ticks(count: 2, emSize: emSize).foregroundStyle(strong)
        case .failedRetryable, .failedPermanent:
            Image(systemName: "exclamationmark.circle.fill").font(font).foregroundStyle(.statusFailure)
                .frame(maxWidth: emSize * markWidth)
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

extension MessageStatus {
    /// A failed send's mark sits beside the bubble so the message changes in place.
    var failed: Bool { self == .failedRetryable || self == .failedPermanent }
}

/// The mark's width, in ems: the double tick's, the widest mark, which every mark takes.
nonisolated private let markWidth: CGFloat = 1.5

/// One tick or two, as strokes 0.7 em tall and markWidth wide at most, narrower where the room less the time gap
/// is: the second tick's short arm is hidden behind the first's long one, as WhatsApp's pair is.
struct Ticks: View {
    let count: Int
    let emSize: CGFloat

    @Environment(\.layoutDirection) private var direction

    var body: some View {
        TickShape(count: count, endsLeft: direction == .rightToLeft)
            .stroke(style: StrokeStyle(lineWidth: emSize * 0.11, lineCap: .round, lineJoin: .round))
            .frame(maxWidth: emSize * markWidth)
            .frame(height: emSize * 0.7)
    }
}

/// The ticks' path in a box markWidth ems wide: each tick a short arm down to the right and a long one up. A tick is a
/// letter-like mark, not a direction: WhatsApp draws it the same way round in a right-to-left row, so it never mirrors.
/// What does follow the layout is the room the mark leaves at its end, beside the words: endsLeft moves the ink over so
/// that room is on the left, as mirroring the path used to.
struct TickShape: Shape {
    let count: Int
    let endsLeft: Bool

    nonisolated var layoutDirectionBehavior: LayoutDirectionBehavior { .fixed }

    nonisolated func path(in rect: CGRect) -> Path {
        let unit = rect.width / markWidth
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
        return endsLeft ? path.offsetBy(dx: unit * 0.08, dy: 0) : path
    }
}
