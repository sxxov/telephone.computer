import CoreClient
import SwiftUI

/// ChatsScreen is the list of chats, every network merged: the app's first screen (Route.chats).
public struct ChatsScreen: View {
    private let core: any CoreAPI

    public init(core: any CoreAPI) {
        self.core = core
    }

    public var body: some View {
        InboxList(core: core)
    }
}
