import SwiftUI

/// ConversationColumn is a conversation under its bar (RFC 6.4): the timeline, and over its foot the bottom inset,
/// which is the reply (the reply sheet, the strip it shrinks to, or nothing) over the composer. The inset is the
/// timeline's bottom safe area, so the timeline scrolls under the composer's glass and keeps its last row clear of it.
/// The timeline is a scroll view, whose least height is none: SwiftUI holds a content's least height back from its
/// inset, so a timeline with one of its own would take its kept lines twice.
/// The composer takes its own height. The reply is offered the room the composer leaves, less the timeline's kept
/// lines (`Count.timelineKeptLines` of body type in a bubble, with the gaps around it), which ReplySheet keeps to: the
/// composer stays in view whatever the reply answers, and the timeline never shrinks to a sliver. The reply and the
/// composer are `Space.x2` apart, a gap that grows with the reply from nothing, so it moves with the reply's motion.
public struct ConversationColumn<Timeline: View, Reply: View, ComposerContent: View>: View {
    private let timeline: Timeline
    private let reply: Reply
    private let composer: ComposerContent

    public init(
        @ViewBuilder timeline: () -> Timeline,
        @ViewBuilder reply: () -> Reply,
        @ViewBuilder composer: () -> ComposerContent
    ) {
        self.timeline = timeline()
        self.reply = reply()
        self.composer = composer()
    }

    public var body: some View {
        timeline
            .safeAreaInset(edge: .bottom, spacing: 0) {
                // Each part is one subview even when it draws nothing, as a screen with no reply, or a foot still
                // waiting on its chat, does: an empty view adds none, and BottomInset finds its parts by place.
                BottomInset {
                    ZStack { reply }
                    ZStack { composer }
                    Text(verbatim: " ")
                        .font(Tokens.Typography.body)
                        .lineLimit(Tokens.Count.timelineKeptLines, reservesSpace: true)
                        .padding(.vertical, Tokens.Layout.bubblePadV)
                        .padding(.top, Tokens.Layout.bubbleBetweenRuns)
                        .padding(.bottom, Tokens.Space.x2)
                        .hidden()
                }
            }
    }
}

/// The bottom inset in the height it is offered, which is the timeline's: the composer at its own height, and the reply
/// in what the composer and the timeline's kept lines leave. The third part, hidden and sized by its content, is those
/// lines in a bubble's padding, with the gap before a run above and the timeline's own `Space.x2` at its end below.
private struct BottomInset: Layout {
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let heights = self.measureHeights(proposal, subviews)
        return CGSize(width: proposal.width ?? 0, height: heights.reply + heights.gap + heights.composer)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let heights = self.measureHeights(proposal, subviews)
        subviews[0].place(at: bounds.origin, proposal: ProposedViewSize(width: bounds.width, height: heights.reply))
        subviews[1].place(
            at: CGPoint(x: bounds.minX, y: bounds.minY + heights.reply + heights.gap),
            proposal: ProposedViewSize(width: bounds.width, height: heights.composer))
        subviews[2].place(at: bounds.origin, proposal: ProposedViewSize(width: bounds.width, height: nil))
    }

    /// The reply's, the gap's and the composer's heights.
    private struct Heights {
        let reply: CGFloat
        let gap: CGFloat
        let composer: CGFloat
    }

    private func measureHeights(_ proposal: ProposedViewSize, _ subviews: Subviews) -> Heights {
        let own = ProposedViewSize(width: proposal.width, height: nil)
        let composer = subviews[1].sizeThatFits(own).height
        let kept = subviews[2].sizeThatFits(own).height
        let room = proposal.height.map { max(0, $0 - composer - kept - Tokens.Space.x2) }
        let reply = subviews[0].sizeThatFits(ProposedViewSize(width: proposal.width, height: room)).height
        return Heights(reply: reply, gap: min(Tokens.Space.x2, reply), composer: composer)
    }
}
