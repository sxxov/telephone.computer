import XCTest

/// A person opens the app on a fresh install that holds the fake inbox (tools/cmd/inbox), signs in, and finds Chats
/// listing its chats. A tap opens a chat; Back returns to Chats; another chat opens, and a pan from the screen's left
/// edge returns to Chats again. Each step waits for the screen it leads to and checks the one it left is gone. The
/// class is nonisolated, as XCTestCase is, and its tests drive the app from the main actor.
nonisolated final class OpenChatJourney: XCTestCase {
    /// How long a screen may take to appear, the first one's sign-in against the local server included.
    private static let wait: TimeInterval = 20
    /// The fake inbox's chats, newest first, and a line from each of the two the journey opens.
    private static let seeded = ["Aisyah", "Family", "Ben", "Book club", "Chen", "Dara"]
    private static let familyLine = "Who is coming on Sunday?"
    private static let aisyahLine = "Yes! 7:30 at the usual place"

    @MainActor
    func testChatsOpensAChatAndBothBackAndTheEdgeSwipeReturn() {
        let app = XCUIApplication()
        app.launch()
        // The Simulator's keychain outlives an uninstall, and with it a session an earlier run signed in, which the
        // app then opens inside: sign in only when it offers to.
        let signIn = app.buttons["Sign in as dev"]
        expect(app.buttons.matching(NSPredicate(format: "label IN %@", ["Sign in as dev", "Chen"])).firstMatch)
        if signIn.exists {
            signIn.tap()
        }
        for title in Self.seeded {
            expect(app.buttons[title])
        }
        // Chats draws no title, so its row for a chat the journey never opens stands for it.
        let chats = app.buttons["Chen"]

        tap(app.buttons["Family"])
        expect(app.navigationBars["Family"])
        expect(app.staticTexts[Self.familyLine])
        expectGone(chats)

        tap(app.navigationBars["Family"].buttons.firstMatch)
        expect(chats)
        expectGone(app.navigationBars["Family"])

        tap(app.buttons["Aisyah"])
        expect(app.navigationBars["Aisyah"])
        expect(app.staticTexts[Self.aisyahLine])
        panFromTheLeftEdge(of: app)
        expect(chats)
        expectGone(app.navigationBars["Aisyah"])
    }

    /// UIKit's edge recognizer takes a pan that starts at the edge's first point and moves at a person's pace; a quick
    /// fling from further in is the content's, which the app leaves to the timeline.
    @MainActor
    private func panFromTheLeftEdge(of app: XCUIApplication) {
        let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0.5)).withOffset(CGVector(dx: 1, dy: 0))
        let end = app.coordinate(withNormalizedOffset: CGVector(dx: 0.8, dy: 0.5))
        start.press(forDuration: 0.05, thenDragTo: end, withVelocity: .slow, thenHoldForDuration: 0.1)
    }

    @MainActor
    private func tap(_ element: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        expect(element, file: file, line: line)
        element.tap()
    }

    @MainActor
    private func expect(_ element: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(element.waitForExistence(timeout: Self.wait), "\(element) never appeared", file: file, line: line)
    }

    @MainActor
    private func expectGone(_ element: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        let gone = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: element)
        XCTAssertEqual(
            XCTWaiter().wait(for: [gone], timeout: Self.wait), .completed, "\(element) stayed", file: file, line: line)
    }
}
