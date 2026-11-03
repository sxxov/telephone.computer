import Chats
import CoreBinding
import CoreClient
import SwiftUI

/// The app: the process's one core, and one window that opens on the chats. The platform adaptor (RFC 5.6) will be the
/// one place that starts the core and hands it the scene's phases; until then nothing calls the core.
@main
struct TelephoneApp: App {
    /// The process's core, bound from Go into Core.xcframework. It lives as long as the process.
    private let core: any CoreAPI = CoreAPIClient(transport: GoCoreTransport(host: { method, _ in
        throw UnansweredHostCall(method: method)
    }))

    var body: some Scene {
        WindowGroup {
            ChatsScreen()
        }
    }
}

/// UnansweredHostCall is the core asking for a platform host method this app does not answer. schema/core declares
/// none yet, so the core makes no such call.
nonisolated struct UnansweredHostCall: Error {
    let method: String
}
