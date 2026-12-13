import XCTest

/// A person opens the app on a fresh install with no chat app linked, signs in, and finds Chats empty, offering to link
/// one. The offer opens the networks the build can link; WhatsApp opens its first step, which asks for a phone number.
/// Back leaves that step, which cancels the link, and Back again returns to the empty Chats. Each step waits for the
/// screen it leads to and checks the one it left is gone. The class is nonisolated, as XCTestCase is, and its tests
/// drive the app from the main actor.
nonisolated final class LinkJourney: XCTestCase {
    /// What the screens say, as a person reads them (ios/Packages/Features/Chats and Linking).
    private static let noChats = "No chats yet"
    private static let linkAChatApp = "Link a chat app"
    private static let networksTitle = "Link a Chat App"
    private static let whatsAppTitle = "Link WhatsApp"
    private static let phoneNumber = "Phone number"

    @MainActor
    func testEmptyChatsOpensWhatsAppsFirstStepAndBackReturns() {
        let app = XCUIApplication()
        app.launch()
        // The journeys' task resets the Simulator's keychain first, so a fresh install opens signed out.
        tap(app.buttons["Sign in as dev"])
        let chats = app.staticTexts[Self.noChats]
        expect(chats)

        tap(app.buttons[Self.linkAChatApp])
        let networks = app.staticTexts[Self.networksTitle]
        expect(networks)
        expectGone(chats)

        // A network's row reads as its name, then what its flow asks of the person.
        tap(app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "WhatsApp")).firstMatch)
        let step = app.staticTexts[Self.whatsAppTitle]
        expect(step)
        expect(app.staticTexts[Self.phoneNumber])
        expectGone(networks)

        tap(app.navigationBars.buttons.firstMatch)
        expect(networks)
        expectGone(step)

        tap(app.navigationBars.buttons.firstMatch)
        expect(chats)
        expect(app.buttons[Self.linkAChatApp])
        expectGone(networks)
    }
}
