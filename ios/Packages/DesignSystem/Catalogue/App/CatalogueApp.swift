import DesignSystem
import SwiftUI

/// The catalogue app (RFC 6.5): every board of the design system, to browse on a Simulator or a phone, and the window
/// the snapshot tests draw the boards in, since Liquid Glass draws only in an app's window.
@main
struct CatalogueApp: App {
    var body: some Scene {
        WindowGroup {
            NavigationStack {
                List(Catalogue.boards) { board in
                    NavigationLink(board.name) {
                        ScrollView {
                            board.view
                        }
                        .navigationTitle(board.name)
                    }
                }
                .navigationTitle("Catalogue")
            }
            .telephoneTheme()
        }
    }
}
