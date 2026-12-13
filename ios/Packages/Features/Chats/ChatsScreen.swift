import CoreClient
import SwiftUI

/// ChatsScreen is the list of chats, every network merged: the app's first screen (Route.chats). openLink takes a
/// person with no chat yet to the link screens (Route.link), on the stack that owns the path.
public struct ChatsScreen: View {
    private let core: any CoreAPI
    private let openLink: () -> Void

    public init(core: any CoreAPI, openLink: @escaping () -> Void) {
        self.core = core
        self.openLink = openLink
    }

    public var body: some View {
        InboxList(core: core, openLink: openLink)
    }
}
