import CoreClient
import SwiftUI

/// Bubble is one message in the timeline, as WhatsApp draws it (C150): an incoming one on the bubble step, lighter than
/// the canvas (R-1), the person's own on the accent's mine role with its own ink (C135). Its row is the message as the
/// core gives it, and time its time as the timeline formats it ("09:41"). The row's run is its place in a run of one
/// sender's messages, which the core decides. Its corners are round, and tight
/// (`Radius.bubbleJoined`) on the sender's side where it touches the bubble above or below; the top one of a run's
/// first is the run's tail. Inside: the sender's name in a group, on a run's first bubble alone; the quote of a reply;
/// the words; and at the bottom-right the time, the person's own status mark and the memory mark, on the words' last
/// line when they fit there. Its reactions sit under it; a failed send's mark, which retries, in the far side's room
/// beside it, so a send that fails changes in place (CH-4). It sets the room above itself, more before a run than
/// inside one, so the timeline adds none, and its height comes from its content alone. No shadow (R-9).
public struct Bubble: View {
    private let row: TimelineRow
    private let message: MessageBody
    private let onRetry: (() -> Void)?
    @StandaloneHit private var hit

    /// onMemories shows a marked message's memories, and onRetry sends a failed one again.
    public init(
        _ row: TimelineRow,
        time: String,
        onMemories: (() -> Void)? = nil,
        onRetry: (() -> Void)? = nil
    ) {
        var shown = row
        if !row.run.startsRun {
            shown.senderName = ""
        }
        message = MessageBody(row: shown, time: time, onMemories: onMemories)
        self.row = row
        self.onRetry = onRetry
    }

    public var body: some View {
        HStack(alignment: .center, spacing: 0) {
            if row.fromMe {
                Spacer(minLength: Tokens.Layout.bubbleFarSide)
            }
            VStack(alignment: row.fromMe ? .trailing : .leading, spacing: Tokens.Space.x0_5) {
                message
                    .padding(.vertical, Tokens.Layout.bubblePadV)
                    .padding(.horizontal, Tokens.Layout.bubblePadH)
                    .background(row.fromMe ? .accentMine : .surfaceConversationBubble, in: shape)
                if !row.reactions.isEmpty {
                    ReactionsCapsule(reactions: row.reactions)
                        .padding(.horizontal, Tokens.Layout.bubblePadH)
                }
            }
            .overlay(alignment: .leading) {
                if row.fromMe && row.status.failed {
                    retry.offset(x: -hit)
                }
            }
            if !row.fromMe {
                Spacer(minLength: Tokens.Layout.bubbleFarSide)
            }
        }
        .padding(.top, row.run.startsRun ? Tokens.Layout.bubbleBetweenRuns : Tokens.Layout.bubbleRunGap)
    }

    /// A failed send's mark, beside the bubble as WhatsApp sets it, in the far side's room: an overlay on the bubble's
    /// leading edge, moved its own width out, so it takes no layout space and a send that fails changes in place
    /// (CH-4); an offset moves its touch area with it. The standalone glyph in a touch target, which a retryable one
    /// sends again on a tap.
    private var retry: some View {
        Button {
            onRetry?()
        } label: {
            StandaloneGlyph(symbol: "exclamationmark.circle.fill")
                .foregroundStyle(.statusFailure)
                .frame(width: hit, height: hit)
                .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .disabled(row.status != .failedRetryable || onRetry == nil)
        .accessibilityLabel(row.status == .failedRetryable ? "Not sent. Retry" : "Not sent")
        .standaloneIconButton()
    }

    /// The bubble's corners: round, and tight on the sender's side at the top (the run's tail, or the bubble above)
    /// and at the bottom while another of the run follows.
    private var shape: UnevenRoundedRectangle {
        let round = Tokens.Radius.bubble
        let tight = Tokens.Radius.bubbleJoined
        let bottom = row.run.endsRun ? round : tight
        return row.fromMe
            ? UnevenRoundedRectangle(
                topLeadingRadius: round, bottomLeadingRadius: round, bottomTrailingRadius: bottom,
                topTrailingRadius: tight, style: .continuous)
            : UnevenRoundedRectangle(
                topLeadingRadius: tight, bottomLeadingRadius: bottom, bottomTrailingRadius: round,
                topTrailingRadius: round, style: .continuous)
    }
}

extension RunPosition {
    var startsRun: Bool { self == .alone || self == .first }
    var endsRun: Bool { self == .alone || self == .last }
}

extension TimelineRow {
    /// A message row of text with nothing else, as a skeleton stands in for one and as the boards build theirs: no
    /// quote, no reactions and no memory mark, sent at the epoch, whose time the bubble does not read, alone in its run
    /// unless run says otherwise. change sets what else a board shows.
    static func sample(
        _ text: String, fromMe: Bool = false, status: MessageStatus = .read, run: RunPosition = .alone,
        _ change: (inout TimelineRow) -> Void = { _ in }
    ) -> TimelineRow {
        var row = TimelineRow(
            key: text, fromMe: fromMe, text: text, sentAt: Date(timeIntervalSince1970: 0), status: status,
            quote: .empty, memory: .noMemoryMark, run: run, summary: .sample(text, fromMe: fromMe))
        change(&row)
        return row
    }
}

extension MessageSummary {
    /// A message in one line, of text alone, as the boards' quotes and previews build theirs.
    static func sample(_ text: String, senderName: String = "", fromMe: Bool = false) -> MessageSummary {
        MessageSummary(senderName: senderName, fromMe: fromMe, text: text, mediaKind: .noMediaKind)
    }
}

/// A message's reactions under its bubble (CH-6): the first emoji used, as many as `Count.reactionsShown`, and past one
/// reaction, how many.
struct ReactionsCapsule: View {
    let reactions: [TimelineRow.Reaction]

    var body: some View {
        let total = reactions.reduce(0) { $0 + Int($1.count) }
        HStack(spacing: Tokens.Space.x0_5) {
            ForEach(reactions.prefix(Tokens.Count.reactionsShown), id: \.emoji) { reaction in
                Text(reaction.emoji)
            }
            if total > 1 {
                Text(total, format: .number)
                    .foregroundStyle(.textSecondary)
            }
        }
        .font(Tokens.Typography.caption)
        .padding(.horizontal, Tokens.Space.x1_5)
        .padding(.vertical, Tokens.Space.x0_5)
        .background(.surfaceConversationReply, in: .capsule)
        .accessibilityElement(children: .combine)
    }
}

#if DEBUG
    struct BubbleBoard: BoardSource {
        var board: Board {
            Board(page: .conversation) {
                Sample("A run from someone, then the person's own: sending, sent, delivered, read") {
                    VStack(spacing: 0) {
                        Bubble(.sample("Are we still on for lunch?", run: .first), time: "09:38")
                        Bubble(
                            .sample("I can book the place near the station, they open at noon", run: .last),
                            time: "09:38")
                        Bubble(.sample("Yes!", fromMe: true, run: .first), time: "09:40")
                        Bubble(.sample("Book it", fromMe: true, status: .delivered, run: .middle), time: "09:40")
                        Bubble(
                            .sample("I'll be there at 12:15", fromMe: true, status: .sent, run: .middle),
                            time: "09:41")
                        Bubble(.sample("Bringing the book", fromMe: true, status: .pending, run: .last), time: "09:41")
                    }
                    .padding(.horizontal, Tokens.Layout.screenMarginList)
                }
                Sample("The time beside the last line when it fits, under it when not; as wide as the longest line") {
                    VStack(spacing: 0) {
                        Bubble(.sample("Ok"), time: "10:02")
                        Bubble(.sample("The table is booked for twelve, by the window, under my name"), time: "10:03")
                        Bubble(
                            .sample("We're on the second floor, take the lift on the left of the stairs"),
                            time: "10:04")
                        Bubble(.sample("Short line,\nand a second", fromMe: true), time: "10:05")
                    }
                    .padding(.horizontal, Tokens.Layout.screenMarginList)
                }
                Sample("One message at each status, the same width at every one") {
                    VStack(spacing: 0) {
                        ForEach([MessageStatus.pending, .sent, .delivered, .read, .failedRetryable], id: \.self) {
                            Bubble(.sample("On my way", fromMe: true, status: $0), time: "09:41", onRetry: {})
                        }
                    }
                    .padding(.horizontal, Tokens.Layout.screenMarginList)
                }
                Sample("In a group: the name on a run's first only, a quote, reactions, edited") {
                    VStack(spacing: 0) {
                        Bubble(.sample("Dinner at 7", run: .first) { $0.senderName = "Mum" }, time: "18:02")
                        Bubble(
                            .sample("Don't be late", run: .last) {
                                $0.senderName = "Mum"
                                $0.reactions = [.init(emoji: "👍", count: 3), .init(emoji: "❤️", count: 1)]
                            }, time: "18:02")
                        Bubble(
                            .sample("On it", fromMe: true) {
                                $0.quote = .message(
                                    .init(summary: .sample("Dinner at 7, don't be late", senderName: "Mum")))
                                $0.edited = true
                            }, time: "18:05")
                        Bubble(
                            .sample("Can someone pick up the cake? 🎂") {
                                $0.senderName = "Daniel"
                                $0.quote = .message(.init(summary: .sample("On it", fromMe: true)))
                            }, time: "18:06")
                    }
                    .padding(.horizontal, Tokens.Layout.screenMarginList)
                }
                Sample("Memories: marked, and room kept while they are read") {
                    VStack(spacing: 0) {
                        Bubble(.sample("The meeting moved to Thursday at 3") { $0.memory = .marked }, time: "11:20")
                        Bubble(.sample("Noted", fromMe: true) { $0.memory = .pending }, time: "11:21")
                    }
                    .padding(.horizontal, Tokens.Layout.screenMarginList)
                }
                Sample("Deleted, and failed") {
                    VStack(spacing: 0) {
                        Bubble(.sample("") { $0.deleted = true }, time: "12:00")
                        Bubble(.sample("", fromMe: true) { $0.deleted = true }, time: "12:01")
                        Bubble(
                            .sample("See you there", fromMe: true, status: .failedRetryable), time: "12:02",
                            onRetry: {})
                    }
                    .padding(.horizontal, Tokens.Layout.screenMarginList)
                }
            }
        }
    }

    #Preview("Bubble") { BubbleBoard() }
#endif
