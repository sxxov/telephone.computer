import DesignSystem
import SwiftUI

/// The catalogue app (RFC 6.5): every board of the design system and every feature screen's preview, to browse on a
/// Simulator or a phone, and the window the snapshot tests draw them in, since Liquid Glass draws only in an app's
/// window.
@main
struct CatalogueApp: App {
    var body: some Scene {
        WindowGroup {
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
    }
}

/// A board's page: every sample, one under another, under the board's name.
struct BoardPage: View {
    let board: CatalogueBoard

    var body: some View {
        ScrollView {
            board.view
        }
        .navigationTitle(board.name)
    }
}
