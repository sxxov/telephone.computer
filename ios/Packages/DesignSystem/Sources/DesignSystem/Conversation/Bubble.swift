import CoreClient
import SwiftUI

/// Bubble is one message in the timeline, as WhatsApp draws it (C150): an incoming one on the bubble step, lighter than
/// the canvas (R-1), the person's own on the accent's mine role with its own ink (C135). Its corners are round, and
/// tight on the sender's side where it touches the bubble above or below, its top one the tail of a run. Inside: the
/// sender's name in a group, the quote of a reply, the words, and at the bottom-right the time, the person's own ticks
/// and the memory mark, on the words' last line when it has room. Its reactions sit under it; a failed send's mark,
/// which retries, beside it. It sets the room above itself, so the timeline adds none, and its height comes from its
/// content alone. No shadow (R-9).
public struct Bubble: View {
    /// Where the bubble is in a run of one sender's messages.
    public enum Run: Sendable {
        case alone, first, middle, last

        var startsRun: Bool { self == .alone || self == .first }
        var endsRun: Bool { self == .alone || self == .last }
    }

    /// One emoji people reacted with (CH-6), and how many did.
    public struct Reaction: Hashable, Sendable {
        public var emoji: String
        public var count: Int

        public init(_ emoji: String, count: Int = 1) {
            self.emoji = emoji
            self.count = count
        }
    }

    /// The message's memory mark (ME-4).
    public enum Memory: Sendable {
        /// The chat is in no Space: no mark, and no room for one.
        case none
        /// The chat is in a Space and the message's memories are still being read: room for the mark, so it changes
        /// no line when it arrives.
        case pending
        /// The message has memories: the mark, which shows them.
        case marked
    }

    private let message: MessageBody
    private let mine: Bool
    private let status: MessageStatus?
    private let run: Run
    private let reactions: [Reaction]
    private let onRetry: (() -> Void)?

    /// time is the message's time as the timeline formats it ("09:41"). status is the person's own message's, for its
    /// ticks; sender is shown above the words, as in a group. onMemories shows a marked message's memories, and
    /// onRetry sends a failed one again.
    public init(
        text: String,
        time: String,
        mine: Bool,
        status: MessageStatus? = nil,
        run: Run = .alone,
        sender: String? = nil,
        quote: Quote.Content? = nil,
        reactions: [Reaction] = [],
        edited: Bool = false,
        deleted: Bool = false,
        memory: Memory = .none,
        onMemories: (() -> Void)? = nil,
        onRetry: (() -> Void)? = nil
    ) {
        message = MessageBody(
            text: text, time: time, mine: mine, status: status, sender: sender, quote: quote, edited: edited,
            deleted: deleted, memory: memory, onMemories: onMemories)
        self.mine = mine
        self.status = status
        self.run = run
        self.reactions = reactions
        self.onRetry = onRetry
    }

    public var body: some View {
        HStack(alignment: .center, spacing: 0) {
            if mine {
                Spacer(minLength: Tokens.Layout.bubbleFarSide)
                if failed {
                    retry
                }
            }
            VStack(alignment: mine ? .trailing : .leading, spacing: Tokens.Space.x0_5) {
                message
                    .padding(.vertical, Tokens.Layout.bubblePadV)
                    .padding(.horizontal, Tokens.Layout.bubblePadH)
                    .background(mine ? .accentMine : .surfaceConversationBubble, in: shape)
                if !reactions.isEmpty {
                    ReactionsCapsule(reactions: reactions)
                        .padding(.horizontal, Tokens.Layout.bubblePadH)
                }
            }
            if !mine {
                Spacer(minLength: Tokens.Layout.bubbleFarSide)
            }
        }
        .padding(.top, run.startsRun ? Tokens.Layout.bubbleBetweenRuns : Tokens.Layout.bubbleRunGap)
    }

    private var failed: Bool {
        status == .failedRetryable || status == .failedPermanent
    }

    /// A failed send's mark, beside the bubble as WhatsApp sets it: a retryable one sends again on a tap.
    private var retry: some View {
        Button {
            onRetry?()
        } label: {
            Image(systemName: "exclamationmark.circle.fill")
                .font(Tokens.Typography.body)
                .foregroundStyle(.statusFailure)
        }
        .buttonStyle(.plain)
        .disabled(status != .failedRetryable || onRetry == nil)
        .padding(.trailing, Tokens.Space.x2)
        .accessibilityLabel(status == .failedRetryable ? "Not sent. Retry" : "Not sent")
    }

    /// The bubble's corners: round, and tight on the sender's side at the top (the run's tail, or the bubble above)
    /// and at the bottom while another of the run follows.
    private var shape: UnevenRoundedRectangle {
        let round = Tokens.Radius.bubble
        let tight = Tokens.Radius.bubbleJoined
        let bottom = run.endsRun ? round : tight
        return mine
            ? UnevenRoundedRectangle(
                topLeadingRadius: round, bottomLeadingRadius: round, bottomTrailingRadius: bottom,
                topTrailingRadius: tight, style: .continuous)
            : UnevenRoundedRectangle(
                topLeadingRadius: tight, bottomLeadingRadius: bottom, bottomTrailingRadius: round,
                topTrailingRadius: round, style: .continuous)
    }
}

/// What a message shows inside its bubble, a suggestion group or the reply sheet: the sender's name, the quote, the
/// words and, at the bottom-right, its meta. The words end with an invisible copy of the meta, so the meta takes the
/// last line's end when it has room and a line of its own when it has not, and the words' first wrap is their final
/// one whatever the status that follows.
struct MessageBody: View {
    let text: String
    let time: String
    let mine: Bool
    let status: MessageStatus?
    let sender: String?
    let quote: Quote.Content?
    let edited: Bool
    let deleted: Bool
    let memory: Bubble.Memory
    let onMemories: (() -> Void)?
    /// Whether the message fills its container's width, as in a suggestion group and the reply sheet, so its meta
    /// takes the container's trailing edge as a bubble's does.
    var fills = false

    var body: some View {
        BubbleColumn {
            if let sender {
                Text(sender)
                    .font(Tokens.Typography.captionStrong)
                    .foregroundStyle(mine ? .textOnMineSecondary : .textSecondary)
                    .lineLimit(1)
            }
            if let quote {
                Quote(quote, on: mine ? .mine : .bubble)
                    .padding(.top, sender == nil ? 0 : Tokens.Layout.bubbleNameToQuote)
                    .padding(.bottom, Tokens.Layout.bubbleQuoteToText)
            }
            Text("\(words)\(metaRoom)")
                .font(Tokens.Typography.body)
                .foregroundStyle(mine ? .textOnMine : .textPrimary)
        }
        .frame(maxWidth: fills ? .infinity : nil, alignment: .leading)
        .overlay(alignment: .bottomTrailing) { meta }
        .accessibilityElement(children: .combine)
    }

    private var words: Text {
        guard deleted else { return Text(verbatim: text) }
        let notice = mine ? "You deleted this message" : "This message was deleted"
        return Text("\(Image(systemName: "nosign")) \(notice)")
            .italic()
            .foregroundStyle(mine ? .textOnMineSecondary : .textSecondary)
    }

    /// The meta's room at the words' end: two en spaces apart from them, then the same runs the meta draws. The line
    /// may break only before the runs, never inside them, so the room is whole on the last line, where the meta sits.
    private var metaRoom: Text {
        Text("\u{2002}\u{2002}\(metaText)\(statusRoom)")
            .font(Tokens.Typography.micro)
            .foregroundStyle(.clear)
    }

    /// The time, and Edited before it, joined by no-break spaces.
    private var label: String {
        (edited ? "Edited \(time)" : time).replacing(" ", with: "\u{00A0}")
    }

    private var memoryGlyph: Text {
        Text("\(Image(systemName: "sparkle"))\u{202F}")
    }

    private var metaText: Text {
        memory == .none ? Text(verbatim: label) : Text("\(memoryGlyph)\(label)")
    }

    private var statusRoom: Text {
        mine && status != nil ? MessageStatusMark.room : Text(verbatim: "")
    }

    private var meta: some View {
        HStack(spacing: 0) {
            switch memory {
            case .none:
                EmptyView()
            case .pending:
                memoryGlyph.hidden()
            case .marked:
                Button {
                    onMemories?()
                } label: {
                    memoryGlyph
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Memories")
            }
            Text(label)
            if mine, let status {
                if status == .failedRetryable || status == .failedPermanent {
                    MessageStatusMark.room.hidden()
                } else {
                    MessageStatusMark(status, on: .mine)
                }
            }
        }
        .font(Tokens.Typography.micro)
        .foregroundStyle(mine ? .textOnMineSecondary : .textSecondary)
        .fixedSize()
    }
}

/// A bubble's column: as wide as its widest line, given the room its row leaves, and each part offered that width,
/// so a quote spans the bubble while the words keep their own wrap.
struct BubbleColumn: Layout {
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width =
            subviews.map { $0.sizeThatFits(ProposedViewSize(width: proposal.width, height: nil)).width }
            .max() ?? 0
        let height = subviews.map { $0.sizeThatFits(ProposedViewSize(width: width, height: nil)).height }
            .reduce(0, +)
        return CGSize(width: width, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var top = bounds.minY
        for subview in subviews {
            let offer = ProposedViewSize(width: bounds.width, height: nil)
            subview.place(at: CGPoint(x: bounds.minX, y: top), proposal: offer)
            top += subview.sizeThatFits(offer).height
        }
    }
}

/// A message's reactions under its bubble (CH-6): up to three of the emoji used and, past one reaction, how many.
struct ReactionsCapsule: View {
    let reactions: [Bubble.Reaction]

    var body: some View {
        let total = reactions.reduce(0) { $0 + $1.count }
        HStack(spacing: Tokens.Space.x0_5) {
            ForEach(reactions.prefix(3), id: \.emoji) { reaction in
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
                        Bubble(text: "Are we still on for lunch?", time: "09:38", mine: false, run: .first)
                        Bubble(
                            text: "I can book the place near the station, they open at noon", time: "09:38",
                            mine: false, run: .last)
                        Bubble(text: "Yes!", time: "09:40", mine: true, status: .read, run: .first)
                        Bubble(text: "Book it", time: "09:40", mine: true, status: .delivered, run: .middle)
                        Bubble(text: "I'll be there at 12:15", time: "09:41", mine: true, status: .sent, run: .middle)
                        Bubble(text: "Bringing the book", time: "09:41", mine: true, status: .pending, run: .last)
                    }
                    .padding(.horizontal, Tokens.Layout.screenMarginList)
                }
                Sample("In a group: the sender's name, a quote, reactions, edited") {
                    VStack(spacing: 0) {
                        Bubble(
                            text: "Dinner at 7, don't be late", time: "18:02", mine: false, sender: "Mum",
                            reactions: [.init("👍", count: 3), .init("❤️")])
                        Bubble(
                            text: "On it", time: "18:05", mine: true, status: .read,
                            quote: .init(sender: "Mum", text: "Dinner at 7, don't be late"), edited: true)
                        Bubble(
                            text: "Can someone pick up the cake? 🎂", time: "18:06", mine: false, sender: "Daniel",
                            quote: .init(sender: "You", text: "On it"))
                    }
                    .padding(.horizontal, Tokens.Layout.screenMarginList)
                }
                Sample("Memories: marked, and room kept while they are read") {
                    VStack(spacing: 0) {
                        Bubble(
                            text: "The meeting moved to Thursday at 3", time: "11:20", mine: false, memory: .marked)
                        Bubble(text: "Noted", time: "11:21", mine: true, status: .read, memory: .pending)
                    }
                    .padding(.horizontal, Tokens.Layout.screenMarginList)
                }
                Sample("Deleted, and failed") {
                    VStack(spacing: 0) {
                        Bubble(text: "", time: "12:00", mine: false, deleted: true)
                        Bubble(text: "", time: "12:01", mine: true, status: .read, deleted: true)
                        Bubble(text: "See you there", time: "12:02", mine: true, status: .failedRetryable, onRetry: {})
                    }
                    .padding(.horizontal, Tokens.Layout.screenMarginList)
                }
            }
        }
    }

    #Preview("Bubble") { BubbleBoard() }
#endif
