import DesignSystem
import SwiftUI

/// The catalogue app (RFC 6.5): every board of the design system and every feature screen's preview, to browse on a
/// Simulator or a phone, and the window the snapshot tests draw them in, since Liquid Glass draws only in an app's
/// window. Launched with `-page <name>`, it shows that page alone instead, as the accessibility audit opens it.
@main
struct CatalogueApp: App {
    private let page = UserDefaults.standard.string(forKey: "page")

    /// A page opened alone is being audited: each text size the audit tries waits until the page has applied it.
    init() {
        if page != nil {
            AuditedTextSize.holdSizeChanges(stall: UserDefaults.standard.double(forKey: "stall"))
        }
    }

    var body: some Scene {
        WindowGroup {
            if let page {
                alone(page, in: UserDefaults.standard.string(forKey: "variant") ?? Variant.all[0].name)
            } else {
                catalogue
            }
        }
    }

    /// The catalogue to browse: every board, then every screen.
    private var catalogue: some View {
        NavigationStack {
            List {
                Section("Boards") {
                    ForEach(Catalogue.boards) { board in
                        NavigationLink(board.name) { BoardPage(board: board) }
                    }
                }
                Section("Screens") {
                    ForEach(CatalogueScreen.all) { screen in
                        NavigationLink(screen.id) { screen.view }
                    }
                }
            }
            .navigationTitle("Catalogue")
        }
        .telephoneTheme()
    }

    /// One page alone, in one variant, by their names: a board's page by the board's name, or a screen's preview by
    /// `<Screen>.<State>`, in the variant's appearance. Its text size is the launch's, by UIKit's own argument, so the
    /// audit can change it to see the text follow. A name the catalogue does not hold stops the app, so the audit
    /// cannot pass on a page it never opened.
    private func alone(_ name: String, in variantName: String) -> some View {
        guard let variant = Variant.all.first(where: { $0.name == variantName }) else {
            preconditionFailure("The launch names no variant the catalogue holds")
        }
        let page: AnyView
        if let board = Catalogue.boards.first(where: { $0.name == name }) {
            // Contrast can stall on text under the catalogue's navigation chrome. A board opened on its own needs
            // no navigation, and clipping the viewport keeps its contents clear of the status bar. The clip runs to the
            // screen's foot, as the audit measures a board: clipped above the home indicator, text there is cut while
            // the audit takes it as whole.
            page = AnyView(
                BoardPage(board: board, audited: true).clipped().ignoresSafeArea(.container, edges: .bottom)
                    .telephoneTheme())
        } else if let screen = CatalogueScreen.all.first(where: { $0.id == name }) {
            page = screen.view
        } else {
            preconditionFailure("The launch names no board or screen the catalogue holds")
        }
        return page.preferredColorScheme(ColorScheme(variant.style)).modifier(AppliedTextSize())
    }
}

/// A board's page: every sample, one under another, under the board's name.
struct BoardPage: View {
    let board: CatalogueBoard
    /// Set when the page is shown alone for the accessibility audit: a strip down its left edge, left of every
    /// sample and hidden from accessibility, scrolls the page down by the length of each drag on it, from where the
    /// last drag took it and never past its end, since a sample's own sheet or list takes a drag on the page itself,
    /// the audit moves the page as it tries other text sizes, and a page held past its end never settles.
    var audited = false
    @State private var position = ScrollPosition(edge: .top)
    @State private var target: CGFloat = 0
    @State private var end: CGFloat = 0

    var body: some View {
        ScrollView {
            board.view
        }
        .scrollPosition($position)
        .onScrollGeometryChange(for: CGFloat.self) { geometry in
            geometry.contentSize.height - geometry.visibleRect.height
        } action: { _, now in
            end = now
        }
        .overlay(alignment: .leading) {
            if audited {
                Color.clear
                    .frame(width: Self.strip)
                    .contentShape(Rectangle())
                    .gesture(
                        DragGesture().onEnded { drag in
                            target = min(target - drag.translation.height, end)
                            if target < end {
                                position.scrollTo(y: target)
                            } else {
                                position.scrollTo(edge: .bottom)
                            }
                        }
                    )
                    .accessibilityHidden(true)
            }
        }
        .navigationTitle(board.name)
    }

    /// The width of the audit's strip: the room left of a sample that spans the page.
    private static let strip: CGFloat = 6
}
