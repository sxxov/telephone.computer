#if DEBUG
    import SwiftUI

    /// The catalogue (RFC 6.5): every component's board, each showing its states on the surface it sits on. A board is
    /// its file's preview and the catalogue app's page, and each of its samples is a snapshot in light, dark and the
    /// largest text, so the art director judges what each preview shows. A component's board is listed here once, in
    /// the order a person meets it: first run, then the chat list, then the conversation.
    public enum Catalogue {
        /// A board's width: an iPhone 17's.
        public static let width: CGFloat = 402
        /// The room a conversation gives its bottom inset on an iPhone 17 with the keyboard down: its height less the
        /// status bar, the conversation bar and the home indicator. A sample of what fills that room is this tall.
        static let room: CGFloat = 724

        public static var boards: [CatalogueBoard] {
            [
                CatalogueBoard("FlowPage", FlowPageBoard()),
                CatalogueBoard("ImportRow", ImportRowBoard()),
                CatalogueBoard("PairingCode", PairingCodeBoard()),
                CatalogueBoard("ChatListRow", ChatListRowBoard()),
                CatalogueBoard("SummaryLine", SummaryLineBoard()),
                CatalogueBoard("Avatar", AvatarBoard()),
                CatalogueBoard("SpaceTile", SpaceTileBoard()),
                CatalogueBoard("Pills", PillsBoard()),
                CatalogueBoard("Callout", CalloutBoard()),
                CatalogueBoard("EmptyState", EmptyStateBoard()),
                CatalogueBoard("ActionButton", ActionButtonBoard()),
                CatalogueBoard("ProviderButton", ProviderButtonBoard()),
                CatalogueBoard("CollectionTimeline", CollectionTimelineBoard()),
                CatalogueBoard("Bubble", BubbleBoard()),
                CatalogueBoard("TimelineCell", TimelineCellBoard()),
                CatalogueBoard("Quote", QuoteBoard()),
                CatalogueBoard("BubbleSkeleton", BubbleSkeletonBoard()),
                CatalogueBoard("TimelineNote", TimelineNoteBoard()),
                CatalogueBoard("Suggestions", SuggestionGroupBoard()),
                CatalogueBoard("Composer", ComposerBoard()),
                CatalogueBoard("FootLine", FootLineBoard()),
                CatalogueBoard("ReplyStrip", ReplyStripBoard()),
                CatalogueBoard("ReplySheet", ReplySheetBoard()),
                CatalogueBoard("HistoryRing", HistoryRingBoard()),
                CatalogueBoard("ContentSwitch", ContentSwitchBoard()),
            ]
        }
    }

    /// One component's board, by name: the whole board, as the catalogue app shows it, and each sample on its own, as
    /// a snapshot draws it, so no image outgrows the window at the largest text.
    public struct CatalogueBoard: Identifiable {
        public let name: String
        private let board: Board
        public var id: String { name }

        init(_ name: String, _ source: some BoardSource) {
            self.name = name
            board = source.board
        }

        /// Every sample, one under another.
        public var view: some View { board }

        /// How many samples the board has.
        public var sampleCount: Int { board.samples.count }

        /// One sample alone, on the board's page.
        public func sample(_ index: Int) -> some View { board.alone(index) }
    }

    /// A component's board: its preview is the board.
    protocol BoardSource: View {
        var board: Board { get }
    }

    extension BoardSource {
        var body: Board { board }
    }

    /// The surface a board's samples sit on, as their screen draws it.
    enum BoardPage {
        /// A screen's page, as the chat list and settings are.
        case screen
        /// The conversation's canvas.
        case conversation

        var fill: Color {
            switch self {
            case .screen: .surfaceScreenBase
            case .conversation: .surfaceConversationCanvas
            }
        }
    }

    /// A board: its samples, one under another, on the page they sit on, at the width of an iPhone 17.
    struct Board: View {
        let page: BoardPage
        let samples: [Sample]

        init(page: BoardPage, @SampleBuilder samples: () -> [Sample]) {
            self.page = page
            self.samples = samples()
        }

        var body: some View {
            VStack(alignment: .leading, spacing: Tokens.Layout.section) {
                ForEach(samples.indices, id: \.self) { index in
                    samples[index]
                }
            }
            .modifier(OnPage(page: page))
        }

        /// One sample, at its own height whatever height it is offered, as a snapshot measures it.
        func alone(_ index: Int) -> some View {
            samples[index].modifier(OnPage(page: page)).fixedSize(horizontal: false, vertical: true)
        }
    }

    /// A board's page around its samples.
    private struct OnPage: ViewModifier {
        let page: BoardPage

        func body(content: Content) -> some View {
            content
                .padding(.vertical, Tokens.Layout.section)
                .frame(width: Catalogue.width, alignment: .leading)
                .background(page.fill)
                .telephoneTheme()
        }
    }

    /// A board's samples, in the order written.
    @resultBuilder
    enum SampleBuilder {
        static func buildBlock(_ samples: Sample...) -> [Sample] { samples }
    }

    /// One sample on a board: what state it shows, then the component, at the page's full width.
    struct Sample: View {
        let title: String
        private let content: AnyView

        init(_ title: String, @ViewBuilder content: () -> some View) {
            self.title = title
            self.content = AnyView(content())
        }

        var body: some View {
            VStack(alignment: .leading, spacing: Tokens.Layout.item) {
                Text(title)
                    .font(Tokens.Typography.caption)
                    .foregroundStyle(.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.horizontal, Tokens.Layout.screenMarginList)
                content
            }
        }
    }
#endif
