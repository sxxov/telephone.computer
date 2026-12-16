import CoreClient
import Foundation

extension InboxRow {
    /// A chat row with a title, its initials and a preview, and nothing else, as the boards and the chat list's
    /// previews build theirs: keyed by its title, and last active at the epoch, whose time a board's row does not read.
    /// change sets what else a sample shows.
    public nonisolated static func makeSample(
        _ title: String, initials: String, _ preview: InboxPreview, _ change: (inout InboxRow) -> Void = { _ in }
    ) -> InboxRow {
        var row = InboxRow(
            key: title, title: title, kind: .direct, preview: preview, lastActivityAt: Date(timeIntervalSince1970: 0),
            initials: initials)
        change(&row)
        return row
    }

    /// Fewer chats than fill a phone's screen, in the core's order, each in a state a row shows: pinned, unread,
    /// muted, the person's own, a group's sender, a voice note and marked unread, last active today, yesterday, within
    /// the week and before it, as seen from now. A photo's preview is ChatListRow's board's alone, since the
    /// accessibility audit measures its inline glyph by its label, wider than it draws, which lint.yml keeps for that
    /// board.
    public nonisolated static func makeScreenOfSampleChats(relativeTo now: Date) -> [InboxRow] {
        func moveBack(_ minutes: Int) -> Date { now.addingTimeInterval(-TimeInterval(minutes * 60)) }
        return [
            .makeSample(
                "Wei Jie", initials: "WJ",
                .message(.makeSample("Sent you the slides", fromMe: true, status: .delivered))
            ) {
                $0.pinned = true
                $0.lastActivityAt = moveBack(16 * 60)
            },
            .makeSample(
                "Aisyah Rahman", initials: "AR",
                .message(.makeSample("Are we still on for lunch tomorrow? I can book the place near the station"))
            ) {
                $0.unread = 3
                $0.lastActivityAt = moveBack(3)
            },
            .makeSample(
                "Family", initials: "F", .message(.makeSample("Dinner at 7, don't be late", senderName: "Mum"))
            ) {
                $0.kind = .group
                $0.unread = 12
                $0.muted = true
                $0.lastActivityAt = moveBack(96)
            },
            .makeSample("Daniel", initials: "D", .message(.makeSample("On my way", fromMe: true))) {
                $0.lastActivityAt = moveBack(12 * 60 + 27)
            },
            .makeSample(
                "Book club", initials: "BC",
                .message(.makeSample("Chapter four for Sunday, everyone", senderName: "Nur Iman"))
            ) {
                $0.kind = .group
                $0.lastActivityAt = moveBack(2 * 24 * 60)
            },
            .makeSample(
                "Nur Iman", initials: "NI",
                .message(
                    .init(summary: .makeSample("", fromMe: true, kind: .voice, durationMs: 7_000), status: .read))
            ) {
                $0.lastActivityAt = moveBack(9 * 24 * 60)
            },
            .makeSample("+60 12-345 6789", initials: "", .message(.makeSample("Thanks!"))) {
                $0.markedUnread = true
                $0.lastActivityAt = moveBack(400 * 24 * 60)
            },
        ]
    }

    /// Chats older than makeScreenOfSampleChats's, a day apart, so a list of both is longer than a screen.
    public nonisolated static func makeOlderSampleChats(relativeTo now: Date) -> [InboxRow] {
        let names = ["Amir", "Bella", "Chen", "Dara", "Elif", "Farah", "Gopal", "Hana", "Imran", "Jia", "Kofi", "Lina"]
        return names.enumerated().map { index, name in
            .makeSample(name, initials: String(name.prefix(1)), .message(.makeSample("See you then"))) {
                $0.lastActivityAt = now.addingTimeInterval(-TimeInterval((10 + index) * 24 * 60 * 60))
            }
        }
    }
}
