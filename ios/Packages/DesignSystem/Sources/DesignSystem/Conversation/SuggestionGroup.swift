import CoreClient
import SwiftUI

/// SuggestionGroup is a message worth replying to with its replies under it (SU-2): one unlabelled group that holds
/// the message, then a real reply if the source links one, then two suggestions, the first in full with its own Send
/// and the second fading into the group, which opens the reply sheet. Tapping a suggestion's words fills the composer;
/// nothing sends by itself. While the suggestions are still arriving, their rows are skeletons at their final size.
/// The group keeps two lines whatever the count, so nothing changes height as they arrive (CH-12): with one suggestion,
/// its second line opens the reply sheet, where Ask asks for others. The group and its rows are the bubble's, not
/// floating controls, so they are not glass (R-3).
public struct SuggestionGroup: View {
    private let message: MessageBody
    private let realReply: MessageSummary?
    private let suggestions: [String]?
    private let actions: ReplyActions
    @StandaloneHit private var hit
    /// The group's second line, the faded suggestion or the line that opens the sheet in its place, stops at two
    /// lines, so the group's height never depends on the count (CH-12).
    private static let secondLineLimit = 2

    /// message is a flagged message's row as the core gives it, with its options (TimelineRow.suggestions), of which
    /// the group draws the first two, skeletons while they arrive, and its real reply, drawn as a quote; time is its
    /// time as the timeline formats it.
    public init(message: TimelineRow, time: String, actions: ReplyActions) {
        self.message = MessageBody(row: message, time: time, onMemories: nil, fills: true)
        self.realReply = message.realReply
        if case .ready(let ready) = message.suggestions {
            self.suggestions = ready.options.map(\.text)
        } else {
            self.suggestions = nil
        }
        self.actions = actions
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: Tokens.Space.x0_5) {
            message
                .padding(.vertical, Tokens.Layout.bubblePadV - Tokens.Space.x1_5)
                .padding(.horizontal, Tokens.Layout.bubblePadH - Tokens.Space.x1_5)
                .padding(.bottom, Tokens.Space.x1)
            if let realReply {
                Quote(realReply, on: .bubble)
                    .clipShape(replyRowShape(last: false))
            }
            if let suggestions {
                if let first = suggestions.first {
                    row(first, last: false, sends: true, placeholder: false)
                }
                if suggestions.count > 1 {
                    row(suggestions[1], last: true, sends: false, placeholder: false)
                        .mask {
                            LinearGradient(colors: [.black, .clear], startPoint: .top, endPoint: .bottom)
                        }
                } else {
                    moreRow
                }
            } else {
                row(SuggestionRowSkeleton.text, last: false, sends: true, placeholder: true)
                row(SuggestionRowSkeleton.text, last: true, sends: false, placeholder: true)
            }
        }
        .padding(Tokens.Space.x1_5)
        .background(.surfaceConversationBubble, in: .rect(cornerRadius: Tokens.Radius.inlineCard))
        // The group is as wide as a bubble may be: the row less the room a bubble leaves on its far side.
        .padding(.trailing, Tokens.Layout.bubbleFarSide)
        .padding(.top, Tokens.Layout.bubbleBetweenRuns)
    }

    /// One suggestion: its words fill the composer on a tap, and the first has its own Send; the second opens the
    /// reply sheet. A placeholder row stands for one still arriving: its words a skeleton, and its Send kept out of
    /// sight in its place.
    private func row(_ words: String, last: Bool, sends: Bool, placeholder: Bool) -> some View {
        HStack(alignment: .center, spacing: Tokens.Space.x2) {
            Text(words)
                .font(Tokens.Typography.body)
                .foregroundStyle(.textPrimary)
                .lineLimit(sends ? nil : Self.secondLineLimit)
                .padding(.vertical, Tokens.Space.x2)
                .frame(maxWidth: .infinity, alignment: .leading)
                .skeleton(placeholder)
            if sends {
                Button {
                    actions.onSend(words)
                } label: {
                    Image(systemName: "arrow.up.circle.fill")
                        .font(Tokens.Typography.body)
                        .imageScale(.large)
                        .foregroundStyle(.accentFill)
                        .frame(width: hit, height: hit)
                        .contentShape(.circle)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Send")
                .standaloneIconButton()
                .opacity(placeholder ? 0 : 1)
            }
        }
        .padding(.leading, Tokens.Space.x3)
        .padding(.trailing, sends ? 0 : Tokens.Space.x3)
        .frame(minHeight: hit)
        .background(.surfaceConversationReply, in: replyRowShape(last: last))
        .contentShape(replyRowShape(last: last))
        .onTapGesture {
            if sends { actions.onInsert(words) } else { actions.onMore() }
        }
        .accessibilityAddTraits(.isButton)
        .allowsHitTesting(!placeholder)
        .accessibilityHidden(placeholder)
    }

    /// The second line beside a lone suggestion: it opens the reply sheet as the faded suggestion does, and says what
    /// the sheet offers in its place.
    private var moreRow: some View {
        Text("Ask for another reply")
            .font(Tokens.Typography.body)
            .foregroundStyle(.textSecondary)
            .lineLimit(Self.secondLineLimit)
            .padding(.vertical, Tokens.Space.x2)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, Tokens.Space.x3)
            .frame(minHeight: hit)
            .background(.surfaceConversationReply, in: replyRowShape(last: true))
            .contentShape(replyRowShape(last: true))
            .onTapGesture(perform: actions.onMore)
            .accessibilityAddTraits(.isButton)
    }
}

/// What a person can do with a message's suggested replies: fill the composer with one (onInsert), send the first of a
/// group (onSend), and open the reply sheet (onMore).
public struct ReplyActions {
    let onInsert: (String) -> Void
    let onSend: (String) -> Void
    let onMore: () -> Void

    public init(
        onInsert: @escaping (String) -> Void = { _ in },
        onSend: @escaping (String) -> Void = { _ in },
        onMore: @escaping () -> Void = {}
    ) {
        self.onInsert = onInsert
        self.onSend = onSend
        self.onMore = onMore
    }
}

/// A reply row's corners, a suggestion's or an option's: tight where it touches another, and concentric with its group
/// at its bottom.
func replyRowShape(last: Bool) -> UnevenRoundedRectangle {
    let tight = Tokens.Radius.inlineCardJoined
    let bottom = last ? Tokens.Radius.inlineCardInner : tight
    return UnevenRoundedRectangle(
        topLeadingRadius: tight, bottomLeadingRadius: bottom, bottomTrailingRadius: bottom,
        topTrailingRadius: tight, style: .continuous)
}

/// What a suggestion row stands for while it arrives: a typical suggestion's length.
enum SuggestionRowSkeleton {
    static let text = "A suggested reply of a typical length"
}

#if DEBUG
    struct SuggestionGroupBoard: BoardSource {
        var board: Board {
            Board(page: .conversation) {
                Sample("Two suggestions: the first with Send, the second fading into the sheet") {
                    SuggestionGroup(
                        message: .makeSample("Are we still on for lunch tomorrow?") {
                            $0.suggestions = .makeSample([
                                "Yes! 12:15 at the usual place?", "Can we push it to Friday instead?",
                            ])
                        },
                        time: "09:38", actions: ReplyActions()
                    )
                    .padding(.horizontal, Tokens.Layout.screenMarginList)
                }
                Sample("A real reply first, in a group") {
                    SuggestionGroup(
                        message: .makeSample("Can someone pick up the cake?") {
                            $0.senderName = "Daniel"
                            $0.suggestions = .makeSample(["I'll grab candles too", "What time should I be there?"])
                            $0.realReply = .makeSample("I'll get it on the way", fromMe: true)
                        },
                        time: "18:06", actions: ReplyActions()
                    )
                    .padding(.horizontal, Tokens.Layout.screenMarginList)
                }
                Sample("Suggestions still arriving") {
                    SuggestionGroup(
                        message: .makeSample("Did you see the email from the landlord?") { $0.suggestions = .arriving },
                        time: "20:14", actions: ReplyActions()
                    )
                    .padding(.horizontal, Tokens.Layout.screenMarginList)
                }
                Sample("One suggestion: the second line opens the sheet, so the group keeps its two lines") {
                    SuggestionGroup(
                        message: .makeSample("Which day works for you?") {
                            $0.suggestions = .makeSample(["Saturday morning works for me"])
                        },
                        time: "11:02", actions: ReplyActions()
                    )
                    .padding(.horizontal, Tokens.Layout.screenMarginList)
                }
            }
        }
    }

    #Preview("Suggestions") { SuggestionGroupBoard() }
#endif
