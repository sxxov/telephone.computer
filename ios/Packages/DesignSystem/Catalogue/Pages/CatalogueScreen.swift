import Chats
import Conversation
import Linking
import SignIn
import SwiftUI

/// One feature screen's preview, by its screen and the state it shows: the preview's own view, which the catalogue app
/// shows, its snapshot draws and the accessibility audit opens, each as the preview does.
struct CatalogueScreen: Identifiable {
    let screen: String
    let state: String
    let view: AnyView

    /// The name the catalogue app opens the screen by, `<Screen>.<State>`.
    var id: String { "\(screen).\(state)" }

    init(_ screen: String, _ state: String, _ view: some View) {
        self.screen = screen
        self.state = state
        self.view = AnyView(view)
    }

    /// Each feature screen's previews, by screen and state, in the order a person meets them. tools/lint/catalogue
    /// fails on a preview in ios/Packages/Features that this list leaves out.
    static let all = [
        CatalogueScreen("SignInScreen", "Idle", SignInScreenIdle()),
        CatalogueScreen("SignInScreen", "SigningIn", SignInScreenSigningIn()),
        CatalogueScreen("SignInScreen", "Refused", SignInScreenRefused()),
        CatalogueScreen("SignInScreen", "Unreachable", SignInScreenUnreachable()),
        CatalogueScreen("SignInScreen", "Dev", SignInScreenDev()),
        CatalogueScreen("SignInScreen", "NoGoogle", SignInScreenNoGoogle()),
        CatalogueScreen("NetworksScreen", "Loading", NetworksScreenLoading()),
        CatalogueScreen("NetworksScreen", "WhatsApp", NetworksScreenWhatsApp()),
        CatalogueScreen("NetworksScreen", "Failed", NetworksScreenFailed()),
        CatalogueScreen("LinkFlowScreen", "Starting", LinkFlowScreenStarting()),
        CatalogueScreen("LinkFlowScreen", "Number", LinkFlowScreenNumber()),
        CatalogueScreen("LinkFlowScreen", "NumberRefused", LinkFlowScreenNumberRefused()),
        CatalogueScreen("LinkFlowScreen", "Asking", LinkFlowScreenAsking()),
        CatalogueScreen("LinkFlowScreen", "Code", LinkFlowScreenCode()),
        CatalogueScreen("LinkFlowScreen", "Unsupported", LinkFlowScreenUnsupported()),
        CatalogueScreen("LinkFlowScreen", "Failed", LinkFlowScreenFailed()),
        CatalogueScreen("LinkFlowScreen", "Complete", LinkFlowScreenComplete()),
        CatalogueScreen("ChatsScreen", "Empty", ChatsScreenEmpty()),
        CatalogueScreen("ChatsScreen", "OneScreen", ChatsScreenOneScreen()),
        CatalogueScreen("ChatsScreen", "ManyRows", ChatsScreenManyRows()),
        CatalogueScreen("ChatsScreen", "Failed", ChatsScreenFailed()),
        CatalogueScreen("ChatsScreen", "FailedWithRows", ChatsScreenFailedWithRows()),
        CatalogueScreen("ConversationScreen", "Waiting", ConversationScreenWaiting()),
        CatalogueScreen("ConversationScreen", "ShortChat", ConversationScreenShortChat()),
        CatalogueScreen("ConversationScreen", "Failed", ConversationScreenFailed()),
        CatalogueScreen("ConversationScreen", "FailedWithRows", ConversationScreenFailedWithRows()),
        CatalogueScreen("ConversationScreen", "Suggestions", ConversationScreenSuggestions()),
        CatalogueScreen("ConversationScreen", "ReplySheet", ConversationScreenReplySheet()),
        CatalogueScreen("ConversationScreen", "ReplyStrip", ConversationScreenReplyStrip()),
    ]
}
