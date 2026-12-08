import CoreClient
import SwiftUI

/// ChatListRow is one chat in the chat list, as WhatsApp lays it out (CH-1): the avatar, the source's name and the
/// time of the last activity, then two lines of the last message's preview, with the person's own ticks before it,
/// and the mute and pin marks and the unread count after it. It is always as tall as two preview lines, so a row never
/// changes height as its preview does. It is named apart from the core's ChatRow, which a screen imports too.
public struct ChatListRow: View {
    private let chat: InboxRow
    private let time: String?
    private let avatar: Image?
    @Environment(\.dynamicTypeSize) private var textSize

    /// chat is the chat as the core gives it, time its last activity as the chat list formats it ("09:41",
    /// "Yesterday"), or nil for a chat with none, which shows no time, and avatar its picture, which the screen
    /// resolves.
    public init(_ chat: InboxRow, time: String?, avatar: Image? = nil) {
        self.chat = chat
        self.time = time
        self.avatar = avatar
    }

    public var body: some View {
        HStack(spacing: Tokens.Layout.rowLeadingGap) {
            Avatar(initials: chat.initials, image: avatar, size: .chatRow)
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
        }
        .padding(.vertical, Tokens.Layout.rowPaddingV)
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder private var timeText: some View {
        if let time {
            Text(time)
                .font(Tokens.Typography.caption)
                .foregroundStyle(chat.unread > 0 && !chat.muted ? .textPrimary : .textSecondary)
        }
    }

    /// A draft is "Draft:" in the accent, then its text, with no ticks, since nothing was sent. The last message has
    /// the person's own ticks before it, and in a group who sent it. The ticks sit over the room the line's first run
    /// keeps for them, so the line's second line wraps to the leading edge, under the ticks.
    private var previewLine: some View {
        Group {
            switch chat.preview {
            case .message(let message):
                SummaryLine(message.summary, preview: true, lines: 2)
            case .draft(let draft):
                Text("\(Text("Draft:").foregroundStyle(.accentFill)) \(Text(verbatim: draft.text))")
                    .lineLimit(2, reservesSpace: true)
            case .empty:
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

    /// The mute and pin marks, then the unread count, or with none, the dot of a chat marked unread.
    private var marks: some View {
        HStack(spacing: Tokens.Space.x1) {
            if chat.muted {
                Image(systemName: "speaker.slash.fill").accessibilityLabel("Muted")
            }
            if chat.pinned {
                Image(systemName: "pin.fill").accessibilityLabel("Pinned")
            }
            if chat.unread > 0 {
                UnreadBadge(Int(chat.unread), muted: chat.muted)
            } else if chat.markedUnread {
                UnreadBadge(nil)
            }
        }
        .font(Tokens.Typography.caption)
        .foregroundStyle(.textSecondary)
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
                Sample(
                    "Marked unread: a dot on the accent, muted or not; then marked with a count, which the count wins"
                ) {
                    VStack(spacing: 0) {
                        ChatListRow(
                            .makeSample(
                                "Aisyah Rahman", initials: "AR", .message(.makeSample("See you at the station"))
                            ) {
                                $0.markedUnread = true
                            }, time: "09:41")
                        Divider()
                        ChatListRow(
                            .makeSample(
                                "Family", initials: "F",
                                .message(.makeSample("Dinner at 7, don't be late", senderName: "Mum"))
                            ) {
                                $0.kind = .group
                                $0.markedUnread = true
                                $0.muted = true
                            }, time: "Tuesday")
                        Divider()
                        ChatListRow(
                            .makeSample("Wei Jie", initials: "WJ", .message(.makeSample("Sent you the slides"))) {
                                $0.markedUnread = true
                                $0.unread = 2
                            }, time: "Yesterday")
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
                Sample("A draft, with no ticks; a long one; then a quiet chat's own line") {
                    VStack(spacing: 0) {
                        ChatListRow(
                            .makeSample("Aisyah Rahman", initials: "AR", .draft(.init(text: "See you at the station"))),
                            time: "09:44")
                        Divider()
                        ChatListRow(
                            .makeSample(
                                "Family", initials: "F",
                                .draft(
                                    .init(
                                        text:
                                            "Dinner at 7 on Saturday, and please bring the folding chairs "
                                            + "from the garage"
                                    ))
                            ) {
                                $0.kind = .group
                                $0.unread = 2
                            }, time: "09:41")
                        Divider()
                        ChatListRow(
                            .makeSample("Book club", initials: "BC", .empty) { $0.kind = .group }, time: "09:40")
                    }
                    .padding(.horizontal, Tokens.Layout.screenMarginList)
                    .background(.surfacePlain)
                }
            }
        }
    }

    #Preview("ChatListRow") { ChatListRowBoard() }
#endif
