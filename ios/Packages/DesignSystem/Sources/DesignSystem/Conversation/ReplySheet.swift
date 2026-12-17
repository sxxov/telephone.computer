import CoreClient
import SwiftUI

/// ReplySheet takes over from a suggestion group, with the composer still under it (SU-3): the message, any real reply,
/// three options each with the line that says where it came from, and the Ask field, which asks for options of the
/// person's own. A tap on its grabber or on the message shrinks it into the reply strip. Its panel is the bubble step,
/// its options the reply step, as the group's are; only the Ask field floats, on Liquid Glass (R-3). While the options
/// are still arriving, their rows are skeletons at their final size. It keeps `Count.skeletonOptions` slots whatever
/// the count, a slot no option fills standing empty at a row's size, so nothing changes height as they arrive (CH-12).
///
/// The sheet keeps to the height its screen offers it, the room between the conversation bar and the composer, so the
/// composer stays in view whatever it answers: the message takes at most `Count.sheetMessageLines` lines, a real reply
/// its quote's one, and once the options outgrow what the room leaves them they scroll inside the sheet, under the
/// message, which stays where it is, and on under Ask, their bar, whose glass softens their edge.
///
/// A drag down on its head, the grabber and the message, shrinks it to its small size, the message, its first option
/// and Ask, and the same drag then goes on to scroll its options back (SheetDrag); a drag up gives it its height back.
/// One that ends past both, `Layout.sheetCollapseDrag` down in all, shrinks it into the reply strip. SwiftUI hands a
/// scroll view's drag to no parent first, so a drag on the options scrolls them alone.
public struct ReplySheet: View {
    private let message: MessageBody
    private let realReply: MessageSummary?
    private let options: [ReplyOption]?
    @Binding private var ask: String
    private let onPick: (ReplyOption) -> Void
    private let onCollapse: () -> Void
    @StandaloneHit private var hit
    /// The options' height, Ask's included, that the drag leaves them: nil while it has taken none.
    @State private var wanted: CGFloat?
    /// The options' height and scroll offset as the drag started, and the heights it measures them by.
    @State private var start: (height: CGFloat, offset: CGFloat)?
    @State private var shown = Shown()
    @State private var position = ScrollPosition(edge: .top)

    /// message is the message's row as the core gives it, whose real reply (TimelineRow.realReply) the sheet draws as a
    /// quote, and time its time as the timeline formats it. options is nil while they are still arriving: the row's
    /// own, or Ask's. ask is the Ask field's words.
    public init(
        message: TimelineRow,
        time: String,
        options: [ReplyOption]?,
        ask: Binding<String>,
        onPick: @escaping (ReplyOption) -> Void,
        onCollapse: @escaping () -> Void,
        shrunk: Bool = false
    ) {
        self.message = MessageBody(
            row: message, time: time, onMemories: nil, fills: true, lines: Tokens.Count.sheetMessageLines)
        self.realReply = message.realReply
        self.options = options
        _ask = ask
        self.onPick = onPick
        self.onCollapse = onCollapse
        _wanted = State(initialValue: shrunk ? 0 : nil)
    }

    /// What the sheet has measured of its options: their height with Ask's, their offset, Ask's and their first row's.
    private struct Shown {
        var height: CGFloat = 0
        var offset: CGFloat = 0
        var ask: CGFloat = 0
        var firstRow: CGFloat = 0
    }

    public var body: some View {
        SheetColumn(wanted: wanted, small: smallRows, ask: shown.ask) {
            VStack(alignment: .leading, spacing: Tokens.Space.x0_5) {
                grabber
                Button(action: onCollapse) {
                    message
                        .padding(.horizontal, Tokens.Layout.bubblePadH - Tokens.Space.x1_5)
                        .padding(.bottom, Tokens.Layout.bubblePadV)
                        .contentShape(.rect)
                }
                .buttonStyle(.plain)
                .accessibilityHint("Shows fewer")
                if let realReply {
                    Quote(realReply, on: .bubble)
                }
            }
            .frame(maxHeight: .infinity, alignment: .top)
            .clipped()
            .gesture(shrinking)
            ScrollView {
                VStack(spacing: Tokens.Space.x0_5) {
                    ForEach(Array(rows.enumerated()), id: \.offset) { index, option in
                        slot(option, at: index)
                            .onGeometryChange(for: CGFloat.self) {
                                $0.size.height
                            } action: {
                                if index == 0 { shown.firstRow = $0 }
                            }
                    }
                }
                .padding(.top, Tokens.Space.x0_5)
            }
            .scrollPosition($position)
            .onScrollGeometryChange(for: CGFloat.self) {
                $0.contentOffset.y
            } action: {
                shown.offset = $1
            }
            .scrollBounceBehavior(.basedOnSize)
            .safeAreaBar(edge: .bottom, spacing: 0) {
                askField.onGeometryChange(for: CGFloat.self) {
                    $0.size.height
                } action: {
                    shown.ask = $0
                }
            }
            .scrollEdgeEffectStyle(.soft, for: .bottom)
            .onGeometryChange(for: CGFloat.self) {
                $0.size.height
            } action: {
                shown.height = $0
            }
        }
        .padding(.horizontal, Tokens.Space.x1_5)
        .padding(.bottom, Tokens.Space.x3)
        .background(
            .surfaceConversationBubble,
            in: UnevenRoundedRectangle(
                topLeadingRadius: Tokens.Radius.sheet, topTrailingRadius: Tokens.Radius.sheet, style: .continuous))
    }

    /// The head's drag: the sheet takes it first, down to its small size, and the options' scroll the rest, back from
    /// where it stood as the drag began. The drag is the only writer of their position while it lasts, since it is not
    /// on them. One that ends past both collapses the sheet.
    private var shrinking: some Gesture {
        DragGesture()
            .onChanged { drag in
                let begin = start ?? (shown.height, shown.offset)
                start = begin
                let split = makeSheetDrag(startHeight: begin.height).split(drag.translation.height)
                wanted = split.height
                position.scrollTo(y: max(0, begin.offset - split.rest))
            }
            .onEnded { drag in
                let begin = start ?? (shown.height, shown.offset)
                start = nil
                if makeSheetDrag(startHeight: begin.height).collapses(drag.translation.height, scrolled: begin.offset) {
                    onCollapse()
                }
            }
    }

    /// The least room the drag leaves the options above Ask: their first row, the gap above it and the soft edge's
    /// depth under it, so that row ends above the edge and only the second's top is under it.
    private var smallRows: CGFloat {
        shown.firstRow + Tokens.Space.x0_5 + Tokens.Layout.sheetOptionsFade
    }

    private func makeSheetDrag(startHeight: CGFloat) -> SheetDrag {
        SheetDrag(height: startHeight, small: shown.ask + smallRows)
    }

    /// The Ask field, floating on Liquid Glass as the options' bar, so they scroll on under it with a soft edge.
    private var askField: some View {
        TextField("Ask…", text: $ask)
            .font(Tokens.Typography.body)
            .foregroundStyle(.textPrimary)
            .padding(.horizontal, Tokens.Space.x4)
            .padding(.vertical, Tokens.Space.x2)
            .frame(minHeight: hit)
            .glassEffect(.regular.interactive(), in: .capsule)
            .padding(.top, Tokens.Space.x2 + Tokens.Space.x0_5)
    }

    /// The sheet's two parts in the height it is offered: the header at the top, whole while the room holds it and
    /// otherwise cut at its foot, so Ask always is; and the options with Ask as their bar, at their own height while
    /// the rest holds them, and otherwise in the rest, where they scroll on under Ask. Offered no height, each part
    /// takes its own.
    private struct SheetColumn: Layout {
        /// The options' height, Ask's included, that a drag leaves them; the room above Ask that it leaves at least;
        /// and Ask's measured height.
        var wanted: CGFloat?
        var small: CGFloat
        var ask: CGFloat

        func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
            let heights = self.measureHeights(proposal, subviews)
            let width =
                subviews.map { $0.sizeThatFits(ProposedViewSize(width: proposal.width, height: nil)).width }
                .max() ?? 0
            return CGSize(width: proposal.width ?? width, height: heights.header + heights.options)
        }

        func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
            let heights = self.measureHeights(ProposedViewSize(width: bounds.width, height: bounds.height), subviews)
            let width = bounds.width
            subviews[0].place(at: bounds.origin, proposal: ProposedViewSize(width: width, height: heights.header))
            subviews[1].place(
                at: CGPoint(x: bounds.minX, y: bounds.minY + heights.header),
                proposal: ProposedViewSize(width: width, height: heights.options))
        }

        /// The header's height, and the options' with their bar, in the height offered. The options' least is their
        /// bar's: what they take offered none, or Ask's measured height if taller, as it is at the accessibility text
        /// sizes, where Ask's least height stops growing and its words do not.
        private func measureHeights(_ proposal: ProposedViewSize, _ subviews: Subviews) -> (
            header: CGFloat, options: CGFloat
        ) {
            let own = subviews.map { $0.sizeThatFits(ProposedViewSize(width: proposal.width, height: nil)).height }
            let least = max(ask, subviews[1].sizeThatFits(ProposedViewSize(width: proposal.width, height: 0)).height)
            let room = proposal.height ?? .infinity
            let header = min(own[0], max(0, room - least))
            let natural = min(own[1], max(least, room - header))
            return (header, min(natural, max(least + small, wanted ?? natural)))
        }
    }

    /// The options, then a skeleton for each slot they leave empty; skeletons alone while they arrive.
    private var rows: [ReplyOption] {
        let own = options ?? []
        let skeleton = ReplyOption(text: SuggestionRowSkeleton.text, memoryCount: 2)
        return own + Array(repeating: skeleton, count: max(0, Tokens.Count.skeletonOptions - own.count))
    }

    /// The row at index: an option, a skeleton while the options arrive, or a slot no option fills, kept at a row's
    /// size and out of sight. The last option is the last row in sight, so its corners meet the sheet's.
    @ViewBuilder private func slot(_ option: ReplyOption, at index: Int) -> some View {
        if let options {
            if index < options.count {
                row(option, last: index == options.count - 1, placeholder: false)
            } else {
                row(option, last: false, placeholder: true).hidden()
            }
        } else {
            row(option, last: index == rows.count - 1, placeholder: true)
        }
    }

    /// The app's own grabber, which shrinks the sheet into the strip on a tap.
    private var grabber: some View {
        Button(action: onCollapse) {
            Capsule()
                .fill(.textTertiary)
                .frame(width: Tokens.Space.x8, height: Tokens.Space.x1)
                .frame(maxWidth: .infinity, minHeight: hit / 2)
                .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Show fewer")
    }

    /// One option. A placeholder row stands for one still arriving: its words a skeleton, its mark kept out of sight,
    /// and the row hidden from accessibility.
    private func row(_ option: ReplyOption, last: Bool, placeholder: Bool) -> some View {
        Button {
            onPick(option)
        } label: {
            VStack(alignment: .leading, spacing: Tokens.Space.x0_5) {
                Text(option.text)
                    .font(Tokens.Typography.body)
                    .foregroundStyle(.textPrimary)
                Label {
                    Text(Self.describeSource(option))
                } icon: {
                    Image(systemName: "sparkle").opacity(placeholder ? 0 : 1)
                }
                .font(Tokens.Typography.caption)
                .foregroundStyle(.textSecondary)
            }
            .skeleton(placeholder)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, Tokens.Space.x3)
            .padding(.vertical, Tokens.Space.x2)
            .background(.surfaceConversationReply, in: replyRowShape(last: last))
            .contentShape(replyRowShape(last: last))
        }
        .buttonStyle(.plain)
        .allowsHitTesting(!placeholder)
        // A placeholder is no button to a screen reader, as on Android: its words are bars, so it would say nothing.
        .accessibilityHidden(placeholder)
    }

    /// The line that says where an option came from ("From 2 memories · Family"), in this app's words from the core's
    /// count and Space name, and with no Space where the option names none.
    static func describeSource(_ option: ReplyOption) -> String {
        let count = option.memoryCount.formatted()
        let memories = option.memoryCount == 1 ? "From \(count) memory" : "From \(count) memories"
        return option.spaceName.isEmpty ? memories : "\(memories) · \(option.spaceName)"
    }
}

#if DEBUG
    struct ReplySheetBoard: BoardSource {
        var board: Board {
            Board(page: .conversation) {
                Sample("Three options, each with where it came from") {
                    ReplySheet(
                        message: .makeSample("Are we still on for lunch tomorrow?"), time: "09:38",
                        options: [
                            .init(text: "Yes! 12:15 at the usual place?", memoryCount: 2, spaceName: "Family"),
                            .init(text: "Can we push it to Friday instead?", memoryCount: 1, spaceName: "Family"),
                            .init(
                                text: "Yes, I'll book the place near the station", memoryCount: 3, spaceName: "Family"),
                        ],
                        ask: .constant(""), onPick: { _ in }, onCollapse: {})
                }
                Sample("A real reply, and the options still arriving") {
                    ReplySheet(
                        message: .makeSample("Can someone pick up the cake?") {
                            $0.senderName = "Daniel"
                            $0.realReply = .makeSample("I'll get it on the way", fromMe: true)
                        },
                        time: "18:06", options: nil, ask: .constant("make it shorter"), onPick: { _ in },
                        onCollapse: {})
                }
                Sample("A long message in the conversation: four lines of it, the options scrolling under Ask") {
                    ConversationColumn {
                        // The timeline's end, over the inset: the person's reply to the message the sheet answers. As a
                        // timeline's scroll view does, it takes whatever height the inset leaves it.
                        Bubble(.makeSample("OK", fromMe: true), time: "18:07")
                            .padding(.horizontal, Tokens.Layout.screenMarginList)
                            .padding(.bottom, Tokens.Space.x2)
                            .frame(minHeight: 0, maxHeight: .infinity, alignment: .bottom)
                    } reply: {
                        ReplySheet(
                            message: .makeSample(Self.long) { $0.senderName = "Daniel" }, time: "18:06",
                            options: [
                                .init(
                                    text: "Yes, let's do Saturday at ten by the lake", memoryCount: 2,
                                    spaceName: "Family"),
                                .init(text: "I'll bring the cake and the candles", memoryCount: 1, spaceName: "Family"),
                                .init(text: "Can we talk about it tonight?", memoryCount: 3, spaceName: "Family"),
                            ],
                            ask: .constant(""), onPick: { _ in }, onCollapse: {})
                    } composer: {
                        Composer(text: .constant(""), onAttach: {}, onSend: {})
                    }
                    .frame(height: Catalogue.room)
                }
                Sample("Words that end flush on the fourth line: whole, the time on a line of its own") {
                    ReplySheet(
                        message: .makeSample(Self.flush), time: "18:06",
                        options: [.init(text: "Yes! 12:15 at the usual place?", memoryCount: 2, spaceName: "Family")],
                        ask: .constant(""), onPick: { _ in }, onCollapse: {})
                }
                Sample("Dragged down to its small size: the message, the first option and Ask, the rest under it") {
                    ReplySheet(
                        message: .makeSample("Are we still on for lunch tomorrow?"), time: "09:38",
                        options: [
                            .init(text: "Yes! 12:15 at the usual place?", memoryCount: 2, spaceName: "Family"),
                            .init(text: "Can we push it to Friday instead?", memoryCount: 1, spaceName: "Family"),
                            .init(
                                text: "Yes, I'll book the place near the station", memoryCount: 3, spaceName: "Family"),
                        ],
                        ask: .constant(""), onPick: { _ in }, onCollapse: {}, shrunk: true)
                }
                Sample("One option: the two slots it leaves kept empty, at a row's size") {
                    ReplySheet(
                        message: .makeSample("Which day works for you?"), time: "11:02",
                        options: [.init(text: "Saturday morning works for me", memoryCount: 1, spaceName: "Family")],
                        ask: .constant(""), onPick: { _ in }, onCollapse: {})
                }
            }
        }

        /// A message whose words end flush on the sheet's fourth line, with no room left there for its time.
        private static let flush = """
            Are we still on for lunch tomorrow? I can do any time after twelve, but I need to be back by two for the \
            call with the bank about the flat, so somewhere near the office would be best for me
            """

        /// A message far longer than the sheet shows of it.
        private static let long = """
            So here is the plan for Saturday, as far as I have it. We meet at the station at nine, take the train to \
            the lake, and walk round to the café on the far side, which opens at ten. Ana brings the blanket, Ben the \
            games, and I'll have the tickets on my phone. If it rains we go to the museum instead and have lunch \
            there. Mum wants to know whether anyone can bring the cake, because she can't carry it on the train, and \
            whether we should book the table by the window again, like last year. Let me know by Thursday evening.
            """
    }

    #Preview("ReplySheet") { ReplySheetBoard() }
#endif
