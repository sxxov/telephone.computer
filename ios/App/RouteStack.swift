import Chats
import Conversation
import CoreClient
import Linking
import Platform
import SwiftUI

/// RouteStack is the app's one navigation stack over the generated Route, opening on Chats, and the one switch that
/// draws each route. A screen pushes with NavigationLink(value:) and never holds the path, so each feature adds only
/// its case here. The path is never saved: after a kill the app opens on Chats.
struct RouteStack: View {
    let core: any CoreAPI
    @State private var path: [Route] = []

    var body: some View {
        NavigationStack(path: $path) {
            drawRoute(.chats)
                .navigationDestination(for: Route.self, destination: drawRoute)
        }
        .popOnlyFromTheEdge()
    }

    @ViewBuilder
    private func drawRoute(_ route: Route) -> some View {
        switch route {
        case .chats:
            ChatsScreen(core: core) { path.append(.link) }
        case .conversation(let conversation):
            ConversationScreen(core: core, chatKey: conversation.chatKey)
        case .link:
            NetworksScreen(core: core)
        case .linkFlow(let flow):
            LinkFlowScreen(core: core, flowKey: flow.flowKey) { path.removeAll() }
        }
    }
}
