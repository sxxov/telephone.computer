import XCTest

/// A person opens the app on a fresh install with no chat app linked, signs in, and finds Chats empty, offering to link
/// one. The offer opens the networks the build can link; WhatsApp opens its first step, which asks for a phone number.
/// Back leaves that step, which cancels the link, and Back again returns to the empty Chats. Then the person links
/// WhatsApp's replay account (proposal 0045), as a person links their own: they type the phone's number, read the code
/// the app shows and type it on the phone, through its keypad. The app says the account is linked and its chats are on
/// their way, and Chats then holds the case's chats. Each step waits for the screen it leads to and checks the one it
/// left is gone. The class is nonisolated, as XCTestCase is, and its tests drive the app from the main actor.
nonisolated final class LinkJourney: XCTestCase {
    /// What the screens say, as a person reads them (ios/Packages/Features/Chats and Linking).
    private static let noChats = "No chats yet"
    private static let linkAChatApp = "Link a chat app"
    private static let networksTitle = "Link a Chat App"
    private static let whatsAppTitle = "Link WhatsApp"
    private static let phoneNumber = "Phone number"
    private static let countryCode = "Country code"
    private static let next = "Continue"
    private static let codeTitle = "Enter This Code"
    private static let linked = "WhatsApp Linked"
    private static let chatsArriving = "Your chats start arriving in a moment."
    private static let openChats = "Open my chats"
    /// How the code reads aloud: WhatsApp's eight characters, one at a time (DesignSystem's PairingCode).
    private static let spokenCode = "^[A-Z0-9]( [A-Z0-9]){7}$"
    /// The pairing-history case's other dated chat, as Chats titles it; the account's own chat is titled with its
    /// number.
    private static let caseChat = "+63078709131"
    /// How long asking for a code may take: the app connects to the replay account's servers first.
    private static let codeWait: TimeInterval = 60
    /// How long the case's chats may take once linked: the phone serves each of its lines once the app has received
    /// the one before, and the bridge backfills in batches.
    private static let historyWait: TimeInterval = 180

    @MainActor
    func testEmptyChatsOpensWhatsAppsFirstStepBackReturnsAndTheReplayAccountLinks() throws {
        let keypad = try Keypad()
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
        let whatsApp = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "WhatsApp")).firstMatch
        tap(whatsApp)
        let step = app.staticTexts[Self.whatsAppTitle]
        expect(step)
        expect(app.staticTexts[Self.phoneNumber])
        expectGone(networks)

        tap(app.navigationBars.buttons.firstMatch)
        expect(networks)
        expectGone(step)

        tap(app.navigationBars.buttons.firstMatch)
        expect(chats)
        expectGone(networks)

        tap(app.buttons[Self.linkAChatApp])
        tap(whatsApp)
        expect(step)
        let number = try keypad.askNumber()
        // The phone number's field is the one editable field that is not the dial code before it.
        let field = app.descendants(matching: .any).matching(
            NSPredicate(
                format: "(elementType == %d OR elementType == %d) AND label != %@",
                XCUIElement.ElementType.textField.rawValue, XCUIElement.ElementType.textView.rawValue, Self.countryCode)
        ).firstMatch
        tap(field)
        field.typeText(number)
        tap(app.buttons[Self.next])

        expect(app.staticTexts[Self.codeTitle], within: Self.codeWait)
        let code = app.staticTexts.matching(NSPredicate(format: "label MATCHES %@", Self.spokenCode)).firstMatch
        expect(code)
        let typed = code.label.replacingOccurrences(of: " ", with: "")
        XCTAssertTrue(try keypad.enterCode(typed), "the phone refused the code")

        expect(app.staticTexts[Self.linked], within: Self.codeWait)
        expect(app.staticTexts[Self.chatsArriving])
        tap(app.buttons[Self.openChats])
        for title in [number, Self.caseChat] {
            expect(
                app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", title)).firstMatch,
                within: Self.historyWait)
        }
        expectGone(chats)
    }
}
