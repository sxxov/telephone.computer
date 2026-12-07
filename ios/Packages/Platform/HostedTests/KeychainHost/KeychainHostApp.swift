import SwiftUI

/// KeychainHostApp is the empty app that hosts DeviceHost's real-keychain tests (HostedTests/project.yml). The
/// keychain answers only code a signed app carries, and the Telephone app cannot host them: its launch starts a core.
@main
struct KeychainHostApp: App {
    var body: some Scene {
        WindowGroup {
            EmptyView()
        }
    }
}
