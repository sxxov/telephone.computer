import DesignSystem
import SwiftUI

/// SpikeBubble draws one message in the timeline: the sender in a group, the text, the time and, on the user's own,
/// its ticks. It is the timeline spike's cell (V2-21), as tall as its text; design system v1's Bubble (V2-23) replaces
/// it.
struct SpikeBubble: View {
    /// Where one of the user's messages stands, as its ticks show it.
    enum Ticks: Sendable {
        case none, pending, sent, delivered, read, failed
    }

    let text: String
    let sender: String?
    let mine: Bool
    let time: Date
    let ticks: Ticks

    init(text: String, sender: String?, mine: Bool, time: Date, ticks: Ticks) {
        self.text = text
        self.sender = sender
        self.mine = mine
        self.time = time
        self.ticks = ticks
    }

    var body: some View {
        HStack(spacing: 0) {
            if mine { Spacer(minLength: Tokens.Space.x10 + Tokens.Space.x6) }
            VStack(alignment: .leading, spacing: Tokens.Space.x0_5) {
                if let sender {
                    Text(sender).font(Tokens.Typography.captionStrong).foregroundStyle(.textSecondary)
                }
                Text(text).font(Tokens.Typography.body).foregroundStyle(mine ? .textOnMine : .textPrimary)
                HStack(spacing: Tokens.Space.x1) {
                    Text(time, format: .dateTime.hour().minute())
                    if let glyph { Image(systemName: glyph) }
                }
                .font(Tokens.Typography.micro)
                .foregroundStyle(ticks == .failed ? .statusFailure : (mine ? .textOnMine : .textSecondary))
                .frame(maxWidth: .infinity, alignment: .trailing)
            }
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, Tokens.Space.x3)
            .padding(.vertical, Tokens.Space.x2)
            .background(
                mine ? Color.accentMine : Color.surfaceConversationBubble,
                in: RoundedRectangle(cornerRadius: Tokens.Radius.bubble))
            if !mine { Spacer(minLength: Tokens.Space.x10 + Tokens.Space.x6) }
        }
        .padding(.horizontal, Tokens.Space.x3)
        .padding(.vertical, Tokens.Space.x0_5)
    }

    private var glyph: String? {
        switch ticks {
        case .none: nil
        case .pending: "clock"
        case .sent: "checkmark"
        case .delivered: "checkmark.circle"
        case .read: "checkmark.circle.fill"
        case .failed: "exclamationmark.circle"
        }
    }
}

#Preview("Incoming and mine") {
    VStack(spacing: 0) {
        SpikeBubble(text: "Running late, on my way", sender: "Aisha", mine: false, time: .now, ticks: .none)
        SpikeBubble(text: "See you soon", sender: nil, mine: true, time: .now, ticks: .read)
        SpikeBubble(text: "Did you see the photos?", sender: nil, mine: true, time: .now, ticks: .failed)
    }
    .background(.surfaceConversationCanvas)
}
