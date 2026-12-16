import XCTest

/// The steps every journey takes: wait for an element and tap it, wait for it to appear, and wait for it to go. A
/// failed wait fails the journey at the line that asked for it.
extension XCTestCase {
    /// How long a screen may take to appear, the first one's sign-in against the local server included.
    static var screenWait: TimeInterval { 20 }

    @MainActor
    func tap(_ element: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        expect(element, file: file, line: line)
        element.tap()
    }

    @MainActor
    func expect(
        _ element: XCUIElement, within wait: TimeInterval = screenWait, file: StaticString = #filePath,
        line: UInt = #line
    ) {
        XCTAssertTrue(element.waitForExistence(timeout: wait), "\(element) never appeared", file: file, line: line)
    }

    @MainActor
    func expectGone(_ element: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        let gone = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: element)
        XCTAssertEqual(
            XCTWaiter().wait(for: [gone], timeout: Self.screenWait), .completed, "\(element) stayed", file: file,
            line: line)
    }
}
