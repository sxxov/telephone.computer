import SwiftUI

/// UnreadBadge is a chat's or a Space's unread count: the number on the accent (C135), or on the quiet grey for a muted
/// chat, as WhatsApp greys a muted chat's count. It grows with the text from its least height. With no count it is the
/// mark of a chat marked unread: the same capsule, empty and always on the accent, as WhatsApp's dot stays green on a
/// muted chat.
public struct UnreadBadge: View {
    private let count: Int?
    private let muted: Bool
    @ScaledMetric(relativeTo: Tokens.TextStyle.caption) private var height = Tokens.Size.count

    public init(_ count: Int?, muted: Bool = false) {
        self.count = count
        self.muted = muted
    }

    public var body: some View {
        Group {
            if let count {
                Text(count, format: .number)
                    .font(Tokens.Typography.captionStrong)
                    .monospacedDigit()
                    .foregroundStyle(muted ? .textSecondary : .textOnAccent)
                    .padding(.horizontal, Tokens.Space.x1_5)
                    .frame(minWidth: height, minHeight: height)
                    .background(muted ? .contentAvatarFill : .accentFill, in: .capsule)
                    .accessibilityLabel("\(count) unread")
            } else {
                Circle().fill(.accentFill)
                    .frame(width: height, height: height)
                    .accessibilityLabel("Marked unread")
            }
        }
    }
}
