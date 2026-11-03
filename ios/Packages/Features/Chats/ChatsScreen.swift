import SwiftUI

/// ChatsScreen is the list of chats, every network merged: the app's first screen (Route.chats). It holds no list yet:
/// InboxList draws one once the app shell gives the screen the process's core.
public struct ChatsScreen: View {
    public init() {}

    public var body: some View {
        ContentUnavailableView("Chats", systemImage: "bubble.left.and.bubble.right")
    }
}
