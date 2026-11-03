import Chats
import SwiftUI

/// The app: one window that opens on the chats. The platform adaptor (RFC 5.6) will create the process's one core
/// here, start it and hand it the scene's phases.
@main
struct TelephoneApp: App {
    var body: some Scene {
        WindowGroup {
            ChatsScreen()
        }
    }
}
