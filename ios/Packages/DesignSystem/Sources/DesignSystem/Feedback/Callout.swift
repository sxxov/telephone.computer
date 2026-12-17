import SwiftUI

/// Callout is an explanation set apart from the page (R-10): one shape for every notice and hint in a flow. A raised
/// surface, lighter than the page (R-1), with the tone's symbol, an optional title, the words, and one quiet action in
/// the words' column. On a surface already raised, such as a list's rows, nothing is lighter to stand on, so it is set
/// in instead, on the inset fill the ladder gives a raised group. A change of its words is announced, as a live
/// region's would be.
public struct Callout: View {
    /// What the callout says.
    public enum Tone: Sendable {
        /// An explanation.
        case plain
        /// A caution: something waits or may not work, in the amber of a status that waits.
        case warning
        /// A loss: something will be gone.
        case destructive
    }

    /// What the callout sits on.
    public enum Host: Sendable {
        /// A page, which the raised surface stands out from.
        case page
        /// A raised surface, such as a list's rows, which the inset fill stands out from.
        case raised
    }

    /// The one quiet action under the words.
    public struct Action {
        let title: String
        let run: () -> Void

        public init(_ title: String, run: @escaping () -> Void) {
            self.title = title
            self.run = run
        }
    }

    private let tone: Tone
    private let symbol: String
    private let title: String?
    private let message: String
    private let action: Action?
    private let host: Host
    /// The glyph column, a standalone icon wide, so the words start in one place in every callout, whatever the
    /// glyph's width.
    @ScaledMetric(relativeTo: Tokens.TextStyle.body) private var glyphColumn = Tokens.Size.iconStandalone
    @Environment(\.dynamicTypeSize) private var textSize

    public init(
        tone: Tone = .plain, symbol: String, title: String? = nil, message: String, action: Action? = nil,
        on host: Host = .page
    ) {
        self.tone = tone
        self.symbol = symbol
        self.title = title
        self.message = message
        self.action = action
        self.host = host
    }

    public var body: some View {
        // At the accessibility sizes the glyph goes above the words, as the system's own rows stack, so the words keep
        // the width.
        let layout =
            textSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: Tokens.Space.x2))
            : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: Tokens.Space.x3))
        layout {
            StandaloneGlyph(symbol: symbol)
                .foregroundStyle(ink)
                .frame(width: glyphColumn)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: Tokens.Space.x1) {
                if let title {
                    Text(title)
                        .font(Tokens.Typography.bodyStrong)
                        .foregroundStyle(.textPrimary)
                }
                Text(message)
                    .font(Tokens.Typography.supporting)
                    .foregroundStyle(title == nil ? .textPrimary : .textSecondary)
                if let action {
                    Button(action: action.run) {
                        Text(action.title)
                            .multilineTextAlignment(.leading)
                    }
                    .font(Tokens.Typography.smallButton)
                    .foregroundStyle(tone == .destructive ? .statusDestructive : .textPrimary)
                    .buttonStyle(.borderless)
                    .padding(.top, Tokens.Space.x1)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .fixedSize(horizontal: false, vertical: true)
        }
        .padding(Tokens.Space.x4)
        .background(fill, in: .rect(cornerRadius: Tokens.Radius.card))
        .accessibilityElement(children: .combine)
        .onChange(of: message) { _, words in
            AccessibilityNotification.Announcement(words).post()
        }
    }

    private var fill: Color {
        switch host {
        case .page: .surfaceScreenRaised
        case .raised: .surfaceScreenInset
        }
    }

    private var ink: Color {
        switch tone {
        case .plain: .textSecondary
        case .warning: .statusOffline
        case .destructive: .statusDestructive
        }
    }
}

#if DEBUG
    struct CalloutBoard: BoardSource {
        var board: Board {
            Board(page: .screen) {
                Sample("An explanation") {
                    Callout(
                        symbol: "lock",
                        message: "Your chat history stays on your phone. Chats you memorise are processed by us and "
                            + "OpenAI, which normally keeps them up to 30 days."
                    )
                    .padding(.horizontal, Tokens.Layout.screenMarginList)
                }
                Sample("Titled, with an action") {
                    Callout(
                        symbol: "pause.circle", title: "Memory import paused",
                        message: "It paused itself to save this month's usage. 1,240 of 5,000 messages read.",
                        action: .init("Resume") {}
                    )
                    .padding(.horizontal, Tokens.Layout.screenMarginList)
                }
                Sample("A caution, and a loss") {
                    VStack(spacing: Tokens.Layout.item) {
                        Callout(
                            tone: .warning, symbol: "wifi.slash",
                            message: "Waiting for the network. Messages will send when you're back online.")
                        Callout(
                            tone: .destructive, symbol: "trash", title: "Clear this chat's memories",
                            message: "Every memory from this chat stops feeding suggestions.",
                            action: .init("Clear memories") {})
                    }
                    .padding(.horizontal, Tokens.Layout.screenMarginList)
                }
                Sample("On a raised list, set in above its rows") {
                    VStack(spacing: 0) {
                        Callout(
                            tone: .warning, symbol: "exclamationmark.triangle", message: "Chats stopped updating",
                            on: .raised
                        )
                        .padding(.vertical, Tokens.Space.x2)
                        ChatListRow(
                            .makeSample("Wei Jie", initials: "WJ", .message(.makeSample("Sent you the slides"))),
                            time: "9:41 AM")
                    }
                    .padding(.horizontal, Tokens.Layout.screenMarginList)
                    .background(.surfaceScreenRaised)
                }
            }
        }
    }

    #Preview("Callout") { CalloutBoard() }
#endif
