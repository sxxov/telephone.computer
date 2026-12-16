import XCTest

/// A person opens the app on a fresh install that holds the fake inbox (tools/cmd/inbox), signs in, and finds Chats
/// listing its chats. A tap opens a chat; Back returns to Chats; another chat opens, and a pan from the screen's left
/// edge returns to Chats again. Each step waits for the screen it leads to and checks the one it left is gone. The
/// class is nonisolated, as XCTestCase is, and its tests drive the app from the main actor.
nonisolated final class OpenChatJourney: XCTestCase {
    /// The fake inbox's chats, newest first, and a line from each of the two the journey opens.
    private static let seeded = ["Aisyah", "Family", "Ben", "Book club", "Chen", "Dara"]
    private static let familyLine = "Who is coming on Sunday?"
    private static let aisyahLine = "Yes! 7:30 at the usual place"

    @MainActor
    func testChatsOpensAChatAndBothBackAndTheEdgeSwipeReturn() {
        let app = XCUIApplication()
        app.launch()
        // A fresh install opens signed out, whatever session an earlier install left in the Simulator's keychain.
        tap(app.buttons["Sign in as dev"])
        for title in Self.seeded {
            expect(findRow(title, in: app))
        }
        let chats = app.navigationBars["Chats"]

        tap(findRow("Family", in: app))
        expect(app.navigationBars["Family"])
        expect(app.staticTexts[Self.familyLine])
        expectGone(chats)

        tap(app.navigationBars["Family"].buttons.firstMatch)
        expect(chats)
        expectGone(app.navigationBars["Family"])

        tap(findRow("Aisyah", in: app))
        expect(app.navigationBars["Aisyah"])
        expect(app.staticTexts[Self.aisyahLine])
        panFromTheLeftEdge(of: app)
        expect(chats)
        expectGone(app.navigationBars["Aisyah"])
    }

    /// A chat's row in Chats, which VoiceOver reads as one button: its title first, then its time and its preview.
    @MainActor
    private func findRow(_ title: String, in app: XCUIApplication) -> XCUIElement {
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", title + ",")).firstMatch
    }

    /// UIKit's edge recognizer takes a pan that starts at the edge's first point and moves at a person's pace; a quick
    /// fling from further in is the content's, which the app leaves to the timeline.
    @MainActor
    private func panFromTheLeftEdge(of app: XCUIApplication) {
        let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0.5)).withOffset(CGVector(dx: 1, dy: 0))
        let end = app.coordinate(withNormalizedOffset: CGVector(dx: 0.8, dy: 0.5))
        start.press(forDuration: 0.05, thenDragTo: end, withVelocity: .slow, thenHoldForDuration: 0.1)
    }
}
