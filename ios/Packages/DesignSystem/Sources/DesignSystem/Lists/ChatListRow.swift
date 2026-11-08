import CoreClient
import SwiftUI

/// ChatListRow is one chat in the chat list, as WhatsApp lays it out (CH-1): the avatar, the source's name and the
/// time of the last activity, then two lines of the last message's preview, with the person's own ticks before it,
/// and the mute and pin marks and the unread count after it. It is always as tall as two preview lines, so a row never
/// changes height as its preview does, and its placeholder is the same row with its words and picture still arriving
/// (C146): the skeleton row, at its final size. It is named apart from the core's ChatRow, which a screen imports too.
public struct ChatListRow: View {
    /// The last message, as the row previews it.
    public struct Preview: Sendable {
        /// Who sent it, in a group; nil in a one-to-one chat and for the person's own message.
        public var sender: String?
        public var text: String
        /// The person's own message's status, for its ticks; nil for someone else's.
        public var status: MessageStatus?

        public init(sender: String? = nil, text: String, status: MessageStatus? = nil) {
            self.sender = sender
            self.text = text
            self.status = status
        }
    }

    private let title: String
    private let avatar: Image?
    private let time: String
    private let preview: Preview
    private let unread: Int
    private let muted: Bool
    private let pinned: Bool
    private let placeholder: Bool
    @Environment(\.dynamicTypeSize) private var textSize

    /// time is the last activity, as the chat list formats it ("09:41", "Yesterday"). placeholder draws the row while
    /// its chat is still arriving: its words and picture as skeleton shapes at their final size.
    public init(
        title: String,
        avatar: Image? = nil,
        time: String,
        preview: Preview,
        unread: Int = 0,
        muted: Bool = false,
        pinned: Bool = false,
        placeholder: Bool = false
    ) {
        self.title = title
        self.avatar = avatar
        self.time = time
        self.preview = preview
        self.unread = unread
        self.muted = muted
        self.pinned = pinned
        self.placeholder = placeholder
    }

    /// The placeholder row the list shows for a chat still arriving.
    public static var skeleton: ChatListRow {
        ChatListRow(
            title: "Aisyah Rahman", time: "09:41", preview: Preview(text: "A preview as long as most of them are"),
            placeholder: true)
    }

    public var body: some View {
        HStack(spacing: Tokens.Layout.rowLeadingGap) {
            Group {
                if placeholder {
                    Circle().fill(.skeletonInk).frame(
                        width: Avatar.Size.chatRow.points, height: Avatar.Size.chatRow.points)
                } else {
                    Avatar(name: title, image: avatar, size: .chatRow)
                }
            }
            VStack(alignment: .leading, spacing: Tokens.Space.x0_5) {
                // At the accessibility sizes the time and the marks go under the name, as the system's own rows
                // stack, so the name and the preview keep the row's width.
                let header =
                    textSize.isAccessibilitySize
                    ? AnyLayout(VStackLayout(alignment: .leading, spacing: Tokens.Space.x0_5))
                    : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: Tokens.Space.x2))
                header {
                    Text(title)
                        .font(Tokens.Typography.rowTitleStrong)
                        .foregroundStyle(.textPrimary)
                        .lineLimit(textSize.isAccessibilitySize ? 2 : 1)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    if textSize.isAccessibilitySize {
                        HStack(spacing: Tokens.Space.x2) {
                            timeText
                            Spacer(minLength: 0)
                            marks
                        }
                    } else {
                        timeText
                    }
                }
                HStack(alignment: .top, spacing: Tokens.Space.x2) {
                    previewLine
                    Spacer(minLength: 0)
                    if !textSize.isAccessibilitySize {
                        marks
                    }
                }
            }
            .skeleton(placeholder)
        }
        .padding(.vertical, Tokens.Layout.rowPaddingV)
        .accessibilityElement(children: .combine)
    }

    private var timeText: some View {
        Text(time)
            .font(Tokens.Typography.caption)
            .foregroundStyle(unread > 0 && !muted ? .textPrimary : .textSecondary)
    }

    private var previewLine: some View {
        HStack(alignment: .firstTextBaseline, spacing: 0) {
            if let status = preview.status {
                MessageStatusMark(status, on: .page)
            }
            Text(previewText)
                .font(Tokens.Typography.supporting)
                .foregroundStyle(.textSecondary)
                .lineLimit(2, reservesSpace: true)
        }
    }

    private var previewText: String {
        guard let sender = preview.sender else { return preview.text }
        return "\(sender): \(preview.text)"
    }

    /// The mute and pin marks and the unread count. A chat still arriving has none to stand in for.
    @ViewBuilder private var marks: some View {
        if !placeholder {
            HStack(spacing: Tokens.Space.x1) {
                if muted {
                    Image(systemName: "speaker.slash.fill").accessibilityLabel("Muted")
                }
                if pinned {
                    Image(systemName: "pin.fill").accessibilityLabel("Pinned")
                }
                if unread > 0 {
                    UnreadBadge(unread, muted: muted)
                }
            }
            .font(Tokens.Typography.caption)
            .foregroundStyle(.textSecondary)
        }
    }
}

#if DEBUG
    struct ChatListRowBoard: BoardSource {
        var board: Board {
            Board(page: .screen) {
                Sample("Unread, from someone; then the person's own, read; muted; pinned") {
                    VStack(spacing: 0) {
                        ChatListRow(
                            title: "Aisyah Rahman", time: "09:41",
                            preview: .init(
                                text: "Are we still on for lunch tomorrow? I can book the place near the station"),
                            unread: 3)
                        Divider()
                        ChatListRow(
                            title: "Wei Jie", time: "Yesterday",
                            preview: .init(text: "Sent you the slides", status: .read))
                        Divider()
                        ChatListRow(
                            title: "Family", time: "Tuesday",
                            preview: .init(sender: "Mum", text: "Dinner at 7, don't be late"), unread: 12, muted: true)
                        Divider()
                        ChatListRow(
                            title: "+60 12-345 6789", time: "08/11/2026",
                            preview: .init(text: "Thanks!", status: .delivered), pinned: true)
                    }
                    .padding(.horizontal, Tokens.Layout.screenMarginList)
                    .background(.surfacePlain)
                }
                Sample("The skeleton row: a chat still arriving, at its final size") {
                    VStack(spacing: 0) {
                        ChatListRow.skeleton
                        Divider()
                        ChatListRow.skeleton
                    }
                    .padding(.horizontal, Tokens.Layout.screenMarginList)
                    .background(.surfacePlain)
                }
                Sample("Sending, and failed") {
                    VStack(spacing: 0) {
                        ChatListRow(title: "Daniel", time: "09:40", preview: .init(text: "On my way", status: .pending))
                        Divider()
                        ChatListRow(
                            title: "Nur Iman", time: "09:12", preview: .init(text: "See you", status: .failedRetryable))
                    }
                    .padding(.horizontal, Tokens.Layout.screenMarginList)
                    .background(.surfacePlain)
                }
            }
        }
    }

    #Preview("ChatListRow") { ChatListRowBoard() }
#endif
