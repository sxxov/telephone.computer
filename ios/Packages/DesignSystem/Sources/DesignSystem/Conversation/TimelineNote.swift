import SwiftUI

/// TimelineNote is a line the timeline itself says, centred between the bubbles as WhatsApp sets it: a day ("Today"),
/// or a notice such as a group's change, in the secondary label on the bubble step.
public struct TimelineNote: View {
    private let text: String

    public init(_ text: String) {
        self.text = text
    }

    public var body: some View {
        Text(text)
            .font(Tokens.Typography.captionStrong)
            .foregroundStyle(.textSecondary)
            .multilineTextAlignment(.center)
            .padding(.horizontal, Tokens.Space.x3)
            .padding(.vertical, Tokens.Space.x1_5)
            .background(.surfaceConversationBubble, in: .rect(cornerRadius: Tokens.Radius.inlineCardInner))
            .frame(maxWidth: .infinity)
            .padding(.top, Tokens.Layout.bubbleBetweenRuns)
    }
}

#if DEBUG
    struct TimelineNoteBoard: BoardSource {
        var board: Board {
            Board(page: .conversation) {
                Sample("A day, and a notice") {
                    VStack(spacing: 0) {
                        TimelineNote("Today")
                        TimelineNote("Daniel changed the group name from \"Dinner\" to \"Family dinner on Saturday\"")
                    }
                    .padding(.horizontal, Tokens.Layout.screenMarginList)
                }
            }
        }
    }

    #Preview("TimelineNote") { TimelineNoteBoard() }
#endif
