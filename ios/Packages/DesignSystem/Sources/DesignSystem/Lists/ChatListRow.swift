import CoreClient
import SwiftUI

/// ChatListRow is one chat in the chat list, as WhatsApp lays it out (CH-1): the avatar, the source's name and the
/// time of the last activity, then two lines of the last message's preview, with the person's own ticks before it,
/// and the mute and pin marks and the unread count after it. It is always as tall as two preview lines, so a row never
/// changes height as its preview does, and its placeholder is the same row with its words and picture still arriving
/// (C146): the skeleton row, at its final size. It is named apart from the core's ChatRow, which a screen imports too.
public struct ChatListRow: View {
    private let chat: InboxRow
    private let time: String?
    private let avatar: Image?
    private let placeholder: Bool
    @Environment(\.dynamicTypeSize) private var textSize

    /// chat is the chat as the core gives it, time its last activity as the chat list formats it ("09:41",
    /// "Yesterday"), or nil for a chat with none, which shows no time, and avatar its picture, which the screen
    /// resolves. placeholder draws the row while its chat is still arriving: its words and picture as skeleton shapes
    /// at their final size.
    public init(_ chat: InboxRow, time: String?, avatar: Image? = nil, placeholder: Bool = false) {
        self.chat = chat
        self.time = time
        self.avatar = avatar
        self.placeholder = placeholder
    }

    /// The placeholder row the list shows for a chat still arriving.
    public static var skeleton: ChatListRow {
        ChatListRow(
            .makeSample(
                "Aisyah Rahman", initials: "AR", .message(.makeSample("A preview as long as most of them are"))),
            time: "09:41", placeholder: true)
    }

    public var body: some View {
        HStack(spacing: Tokens.Layout.rowLeadingGap) {
            Group {
                if placeholder {
                    Circle().fill(.skeletonInk).frame(
                        width: Avatar.Size.chatRow.points, height: Avatar.Size.chatRow.points)
                } else {
                    Avatar(initials: chat.initials, image: avatar, size: .chatRow)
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
                    Text(chat.title)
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
        // A skeleton row is no element at all, as on Android: its words are bars, so it would be a stop saying nothing.
        .accessibilityHidden(placeholder)
    }

    @ViewBuilder private var timeText: some View {
        if let time {
            Text(time)
                .font(Tokens.Typography.caption)
                .foregroundStyle(chat.unread > 0 && !chat.muted ? .textPrimary : .textSecondary)
        }
    }

    /// The last message: the person's own ticks before it, and in a group who sent it. The ticks sit over the room
    /// the line's first run keeps for them, so the line's second line wraps to the leading edge, under the ticks.
    private var previewLine: some View {
        Group {
            if case .message(let message) = chat.preview {
                SummaryLine(message.summary, preview: true, lines: 2)
            } else {
                Text(verbatim: "").lineLimit(2, reservesSpace: true)
            }
        }
        .font(Tokens.Typography.supporting)
        .foregroundStyle(.textSecondary)
        .overlay(alignment: .topLeading) {
            if case .message(let message) = chat.preview, message.summary.fromMe {
                MessageStatusMark(message.status, on: .page)
            }
        }
    }

    /// The mute and pin marks and the unread count. A chat still arriving has none to stand in for.
    @ViewBuilder private var marks: some View {
        if !placeholder {
            HStack(spacing: Tokens.Space.x1) {
                if chat.muted {
                    Image(systemName: "speaker.slash.fill").accessibilityLabel("Muted")
                }
                if chat.pinned {
                    Image(systemName: "pin.fill").accessibilityLabel("Pinned")
                }
                if chat.unread > 0 {
                    UnreadBadge(Int(chat.unread), muted: chat.muted)
                }
            }
            .font(Tokens.Typography.caption)
            .foregroundStyle(.textSecondary)
        }
    }
}

extension InboxRow {
    /// A chat row with a title, its initials and a preview, and nothing else, as the skeleton row stands in for one
    /// and as the boards build theirs: last active at the epoch, whose time the row does not read. change sets what
    /// else a board shows.
    static func makeSample(
        _ title: String, initials: String, _ preview: InboxPreview, _ change: (inout InboxRow) -> Void = { _ in }
    ) -> InboxRow {
        var row = InboxRow(
            key: title, title: title, kind: .direct, preview: preview, lastActivityAt: Date(timeIntervalSince1970: 0),
            initials: initials)
        change(&row)
        return row
    }
}

extension InboxPreview.Message {
    /// A preview of someone's message, or with fromMe, of the person's own.
    static func makeSample(
        _ text: String, fromMe: Bool = false, status: MessageStatus = .read, senderName: String = ""
    ) -> InboxPreview.Message {
        InboxPreview.Message(summary: .makeSample(text, senderName: senderName, fromMe: fromMe), status: status)
    }
}

#if DEBUG
    struct ChatListRowBoard: BoardSource {
        var board: Board {
            Board(page: .screen) {
                Sample("Unread, from someone; then the person's own, read; muted; pinned") {
                    VStack(spacing: 0) {
                        ChatListRow(
                            .makeSample(
                                "Aisyah Rahman", initials: "AR",
                                .message(
                                    .makeSample(
                                        "Are we still on for lunch tomorrow? I can book the place near the station")
                                )
                            ) { $0.unread = 3 }, time: "09:41")
                        Divider()
                        ChatListRow(
                            .makeSample(
                                "Wei Jie", initials: "WJ", .message(.makeSample("Sent you the slides", fromMe: true))),
                            time: "Yesterday")
                        Divider()
                        ChatListRow(
                            .makeSample(
                                "Family", initials: "F",
                                .message(.makeSample("Dinner at 7, don't be late", senderName: "Mum"))
                            ) {
                                $0.kind = .group
                                $0.unread = 12
                                $0.muted = true
                            }, time: "Tuesday")
                        Divider()
                        ChatListRow(
                            .makeSample(
                                "+60 12-345 6789", initials: "",
                                .message(.makeSample("Thanks!", fromMe: true, status: .delivered))
                            ) { $0.pinned = true }, time: "08/11/2026")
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
                        ChatListRow(
                            .makeSample(
                                "Daniel", initials: "D",
                                .message(.makeSample("On my way", fromMe: true, status: .pending))),
                            time: "09:40")
                        Divider()
                        ChatListRow(
                            .makeSample(
                                "Nur Iman", initials: "NI",
                                .message(.makeSample("See you", fromMe: true, status: .failedRetryable))),
                            time: "09:12")
                    }
                    .padding(.horizontal, Tokens.Layout.screenMarginList)
                    .background(.surfacePlain)
                }
                Sample("Media and deleted: a photo in a group, the person's own voice note, a deleted message") {
                    VStack(spacing: 0) {
                        ChatListRow(
                            .makeSample(
                                "Family", initials: "F",
                                .message(
                                    .init(summary: .makeSample("", senderName: "Mum", kind: .photo), status: .read))
                            ) { $0.kind = .group }, time: "09:30")
                        Divider()
                        ChatListRow(
                            .makeSample(
                                "Wei Jie", initials: "WJ",
                                .message(
                                    .init(
                                        summary: .makeSample("", fromMe: true, kind: .voice, durationMs: 7_000),
                                        status: .delivered))),
                            time: "09:28")
                        Divider()
                        ChatListRow(
                            .makeSample(
                                "Daniel", initials: "D",
                                .message(.init(summary: .makeSample("", deleted: true), status: .read))),
                            time: "Yesterday")
                    }
                    .padding(.horizontal, Tokens.Layout.screenMarginList)
                    .background(.surfacePlain)
                }
                Sample("The person's own in right-to-left words; then a right-to-left layout") {
                    VStack(spacing: 0) {
                        ChatListRow(
                            .makeSample(
                                "Daniel", initials: "D", .message(.makeSample("נתראה מחר בבוקר", fromMe: true))),
                            time: "09:20")
                        Divider()
                        ChatListRow(
                            .makeSample(
                                "Nur Iman", initials: "NI",
                                .message(
                                    .makeSample(
                                        "هل ما زلنا على موعد الغداء غدًا؟ يمكنني حجز المكان القريب من المحطة",
                                        fromMe: true, status: .delivered))),
                            time: "09:12")
                        Divider()
                        ChatListRow(
                            .makeSample(
                                "Wei Jie", initials: "WJ", .message(.makeSample("Sent you the slides", fromMe: true))),
                            time: "Yesterday"
                        )
                        .environment(\.layoutDirection, .rightToLeft)
                    }
                    .padding(.horizontal, Tokens.Layout.screenMarginList)
                    .background(.surfacePlain)
                }
                Sample("A quiet chat, with no message and so no time; then one pinned") {
                    // As the core sends one: no message and no last activity, so the list formats no time.
                    VStack(spacing: 0) {
                        ChatListRow(
                            .makeSample("Aisyah Rahman", initials: "AR", .empty) { $0.lastActivityAt = nil },
                            time: nil)
                        Divider()
                        ChatListRow(
                            .makeSample("Book club", initials: "BC", .empty) {
                                $0.kind = .group
                                $0.pinned = true
                                $0.lastActivityAt = nil
                            }, time: nil)
                    }
                    .padding(.horizontal, Tokens.Layout.screenMarginList)
                    .background(.surfacePlain)
                }
            }
        }
    }

    #Preview("ChatListRow") { ChatListRowBoard() }
#endif
