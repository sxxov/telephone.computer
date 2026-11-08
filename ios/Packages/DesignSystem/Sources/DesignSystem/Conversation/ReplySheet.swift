import SwiftUI

/// ReplySheet takes over from a suggestion group, with the composer still under it (SU-3): the message, any real reply,
/// three options each with the line that says where it came from, and the Ask field, which asks for options of the
/// person's own. A tap on its grabber, or the conversation's drag, shrinks it into the reply strip. Its panel is the
/// bubble step, its options the reply step, as the group's are; only the Ask field floats, on Liquid Glass (R-3). While
/// the options are still arriving, their rows are skeletons at their final size.
public struct ReplySheet: View {
    /// One suggested reply, and where it came from ("From 2 memories · Family").
    public struct Option: Hashable, Sendable {
        public var text: String
        public var source: String

        public init(_ text: String, source: String) {
            self.text = text
            self.source = source
        }
    }

    private let message: MessageBody
    private let realReply: Quote.Content?
    private let options: [Option]?
    @Binding private var ask: String
    private let onPick: (Option) -> Void
    private let onCollapse: () -> Void
    @StandaloneHit private var hit

    /// options is nil while they are still arriving. ask is the Ask field's words.
    public init(
        text: String,
        time: String,
        sender: String? = nil,
        realReply: Quote.Content? = nil,
        options: [Option]?,
        ask: Binding<String>,
        onPick: @escaping (Option) -> Void,
        onCollapse: @escaping () -> Void
    ) {
        message = MessageBody(
            text: text, time: time, mine: false, status: nil, sender: sender, quote: nil, edited: false,
            deleted: false, memory: .none, onMemories: nil, fills: true)
        self.realReply = realReply
        self.options = options
        _ask = ask
        self.onPick = onPick
        self.onCollapse = onCollapse
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: Tokens.Space.x0_5) {
            grabber
            message
                .padding(.horizontal, Tokens.Layout.bubblePadH - Tokens.Space.x1_5)
                .padding(.bottom, Tokens.Layout.bubblePadV)
            if let realReply {
                Quote(realReply, on: .bubble)
            }
            ForEach(Array(rows.enumerated()), id: \.offset) { index, option in
                row(option, last: index == rows.count - 1, placeholder: options == nil)
            }
            TextField("Ask…", text: $ask)
                .font(Tokens.Typography.body)
                .foregroundStyle(.textPrimary)
                .padding(.horizontal, Tokens.Space.x4)
                .padding(.vertical, Tokens.Space.x2)
                .frame(minHeight: hit)
                .glassEffect(.regular.interactive(), in: .capsule)
                .padding(.top, Tokens.Space.x2)
        }
        .padding(.horizontal, Tokens.Space.x1_5)
        .padding(.bottom, Tokens.Space.x3)
        .background(
            .surfaceConversationBubble,
            in: UnevenRoundedRectangle(
                topLeadingRadius: Tokens.Radius.sheet, topTrailingRadius: Tokens.Radius.sheet, style: .continuous))
    }

    private var rows: [Option] {
        options ?? Array(repeating: Option(SuggestionRowSkeleton.text, source: "From 2 memories"), count: 3)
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

    /// One option. A placeholder row stands for one still arriving: its words a skeleton, its mark kept out of sight.
    private func row(_ option: Option, last: Bool, placeholder: Bool) -> some View {
        Button {
            onPick(option)
        } label: {
            VStack(alignment: .leading, spacing: Tokens.Space.x0_5) {
                Text(option.text)
                    .font(Tokens.Typography.body)
                    .foregroundStyle(.textPrimary)
                Label {
                    Text(option.source)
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
            .background(.surfaceConversationReply, in: shape(last: last))
            .contentShape(shape(last: last))
        }
        .buttonStyle(.plain)
        .allowsHitTesting(!placeholder)
    }

    private func shape(last: Bool) -> UnevenRoundedRectangle {
        let tight = Tokens.Radius.inlineCardJoined
        let bottom = last ? Tokens.Radius.inlineCardInner : tight
        return UnevenRoundedRectangle(
            topLeadingRadius: tight, bottomLeadingRadius: bottom, bottomTrailingRadius: bottom,
            topTrailingRadius: tight, style: .continuous)
    }
}

#if DEBUG
    struct ReplySheetBoard: BoardSource {
        var board: Board {
            Board(page: .conversation) {
                Sample("Three options, each with where it came from") {
                    ReplySheet(
                        text: "Are we still on for lunch tomorrow?", time: "09:38",
                        options: [
                            .init("Yes! 12:15 at the usual place?", source: "From 2 memories · Family"),
                            .init("Can we push it to Friday instead?", source: "From 1 memory · Family"),
                            .init("Yes, I'll book the place near the station", source: "From 3 memories · Family"),
                        ],
                        ask: .constant(""), onPick: { _ in }, onCollapse: {})
                }
                Sample("A real reply, and the options still arriving") {
                    ReplySheet(
                        text: "Can someone pick up the cake?", time: "18:06", sender: "Daniel",
                        realReply: .init(sender: "You replied", text: "I'll get it on the way"),
                        options: nil, ask: .constant("make it shorter"), onPick: { _ in }, onCollapse: {})
                }
            }
        }
    }

    #Preview("ReplySheet") { ReplySheetBoard() }
#endif
