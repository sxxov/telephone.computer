import SwiftUI

/// FlowAction is one of a flow page's bottom actions: its words, what a tap does, and, for the primary, whether it
/// waits on what the tap started.
public struct FlowAction {
    let title: String
    let waiting: Bool
    let run: () -> Void

    public init(_ title: String, waiting: Bool = false, run: @escaping () -> Void) {
        self.title = title
        self.waiting = waiting
        self.run = run
    }
}

/// FlowPage is the frame of every setup screen, first run's and linking's alike: a title, a subtitle, the page's own
/// content in the illustration slot, a note in the secondary style at the content's foot, and the bottom actions, if
/// any, with Skip in the navigation bar when the caller gives one. The content scrolls at the largest text while the
/// actions stay on screen. The primary waits in place: a progress indicator takes its words' place, the button keeps
/// its size, and a tap while it waits does nothing, so nothing moves under a finger (C146).
public struct FlowPage<Illustration: View>: View {
    private let title: String
    private let subtitle: String
    private let note: String?
    private let primary: FlowAction?
    private let secondary: FlowAction?
    private let skip: (() -> Void)?
    private let illustration: Illustration

    public init(
        title: String, subtitle: String, note: String? = nil, primary: FlowAction?, secondary: FlowAction? = nil,
        skip: (() -> Void)? = nil, @ViewBuilder illustration: () -> Illustration
    ) {
        self.title = title
        self.subtitle = subtitle
        self.note = note
        self.primary = primary
        self.secondary = secondary
        self.skip = skip
        self.illustration = illustration()
    }

    public var body: some View {
        GeometryReader { room in
            ScrollView {
                content.frame(minHeight: room.size.height, alignment: .top)
            }
            .scrollBounceBehavior(.basedOnSize)
        }
        .safeAreaBar(edge: .bottom, spacing: 0) { actions }
        .scrollEdgeEffectStyle(.soft, for: .bottom)
        .background(.surfaceScreenBase)
        .toolbar {
            if let skip {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Skip", action: skip)
                }
            }
        }
    }

    /// The words, the slot and, pushed to the foot of the room while the page is short, the note.
    private var content: some View {
        VStack(alignment: .leading, spacing: Tokens.Layout.section) {
            VStack(alignment: .leading, spacing: Tokens.Layout.item) {
                Text(title)
                    .font(Tokens.Typography.screenTitle)
                    .foregroundStyle(.textPrimary)
                    .accessibilityAddTraits(.isHeader)
                Text(subtitle)
                    .font(Tokens.Typography.body)
                    .foregroundStyle(.textSecondary)
            }
            .fixedSize(horizontal: false, vertical: true)
            illustration
                .frame(maxWidth: .infinity)
            Spacer(minLength: 0)
            if let note {
                Text(note)
                    .font(Tokens.Typography.supporting)
                    .foregroundStyle(.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.horizontal, Tokens.Layout.screenMarginTitle)
        .padding(.vertical, Tokens.Layout.actionArea)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var actions: some View {
        VStack(spacing: Tokens.Layout.item) {
            if let primary {
                ActionButtonSurface(
                    prominence: .primary, action: { if !primary.waiting { primary.run() } },
                    label: {
                        ZStack {
                            // Hidden rather than transparent: a transparent Text stays in the accessibility tree,
                            // where the audit measures ink that is not drawn. Hidden keeps its size and leaves it.
                            if primary.waiting {
                                Text(primary.title).hidden()
                            } else {
                                Text(primary.title)
                            }
                            ProgressView()
                                .tint(.textOnAccent)
                                .opacity(primary.waiting ? 1 : 0)
                                .accessibilityHidden(true)
                        }
                    }
                )
                .accessibilityLabel(primary.title)
                .accessibilityValue(primary.waiting ? "Waiting" : "")
            }
            if let secondary {
                ActionButton(secondary.title, prominence: .secondary, action: secondary.run)
            }
        }
        .padding(Tokens.Layout.actionArea)
    }
}

extension FlowPage where Illustration == EmptyView {
    /// A page whose words are its whole content.
    public init(
        title: String, subtitle: String, note: String? = nil, primary: FlowAction?, secondary: FlowAction? = nil,
        skip: (() -> Void)? = nil
    ) {
        self.init(
            title: title, subtitle: subtitle, note: note, primary: primary, secondary: secondary, skip: skip
        ) { EmptyView() }
    }
}

#if DEBUG
    struct FlowPageBoard: BoardSource {
        var board: Board {
            Board(page: .screen) {
                Sample("A page with a secondary") {
                    page {
                        FlowPage(
                            title: "First Space",
                            subtitle: "A Space shares memories from the chats you choose with the people you invite.",
                            primary: FlowAction("Create a Space") {}, secondary: FlowAction("Not now") {})
                    }
                }
                Sample("A page with no secondary") {
                    page {
                        FlowPage(
                            title: "You're All Set", subtitle: "Your chats are in one place.",
                            primary: FlowAction("Open my chats") {})
                    }
                }
                Sample("The illustration and the note") {
                    page {
                        FlowPage(
                            title: "Private by Design",
                            subtitle: "Your chat history stays on your phone. Chats you memorise are processed by us "
                                + "and OpenAI, which normally keeps them up to 30 days.",
                            note: "Your linked accounts stay on this phone.",
                            primary: FlowAction("Continue") {},
                            illustration: {
                                Image(systemName: "lock")
                                    .resizable()
                                    .scaledToFit()
                                    .frame(width: Tokens.Size.avatarHeader, height: Tokens.Size.avatarHeader)
                                    .foregroundStyle(.textSecondary)
                                    .accessibilityHidden(true)
                            })
                    }
                }
                Sample("The primary waiting") {
                    page {
                        FlowPage(
                            title: "Get a Nudge",
                            subtitle: "Get a notification for every message, as each app sends it. Muted chats stay "
                                + "quiet.",
                            primary: FlowAction("Continue", waiting: true) {})
                    }
                }
            }
        }

        /// A page at a screen's height, grown with the text size. It is drawn outside a navigation stack, so Skip,
        /// which sits in the stack's bar, shows on the first screen that offers it rather than here: a stack inside a
        /// board gives the page a second navigation bar, which the accessibility audit takes for the page's own.
        private func page(@ViewBuilder _ page: () -> some View) -> some View {
            BoardScreenRoom(page: page())
        }
    }

    /// The room a screen under a navigation bar gives a page on an iPhone 17, which the page fills; a board has no
    /// screen to fill. It grows with the text size: a screen scrolls its words clear of the actions at the largest
    /// text, and a board, which cannot scroll a sample's own page, shows them clear instead. It grows as a heading
    /// does, which leaves each sample's words clear of its actions; growing as the body does makes the board too long
    /// for the accessibility audit to page.
    private struct BoardScreenRoom<Page: View>: View {
        @ScaledMetric(relativeTo: Tokens.TextStyle.heading) private var height: CGFloat = 640
        let page: Page

        var body: some View {
            page.frame(height: height)
        }
    }

    #Preview("FlowPage") { FlowPageBoard() }
#endif
