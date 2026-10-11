import XCTest

final class MessengerUITests: XCTestCase {
    func testDisposableGroupPickerScrolls() {
        continueAfterFailure = false
        let app = XCUIApplication(bundleIdentifier: "computer.telephone.messenger")
        app.launch()
        _ = unique(app.staticTexts.matching(identifier: "Connections ready · 0 loaded accounts"))
        unique(app.buttons.matching(identifier: "Groups · All Chats")).tap()
        let listQuery = app.scrollViews.containing(.staticText, identifier: "Paid groups")
        XCTAssertEqual(unique(listQuery).buttons.count, 1, "The disposable fixture must start with only All Chats")

        for number in 1...5 {
            let name = String(format: "Automation filter %02d", number)
            let input = unique(app.textFields.matching(identifier: "New local filter name"))
            XCTAssertEqual(input.value as? String, "New filter")
            input.tap()
            input.typeText(name)
            if app.keyboards.count == 0 {
                unique(app.buttons.matching(identifier: "Create")).tap()
            } else {
                XCTAssertEqual(app.keyboards.count, 1)
                unique(app.keyboards.buttons.matching(identifier: "Done")).tap()
            }
            _ = unique(app.buttons.matching(identifier: name))
            let cleared = NSPredicate { _, _ in
                input.value as? String == "New filter"
            }
            XCTAssertEqual(
                XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: cleared, object: nil)], timeout: 5),
                .completed
            )
        }

        unique(unique(listQuery).buttons.matching(identifier: "All Chats")).tap()
        _ = unique(app.buttons.matching(identifier: "Groups · All Chats"))
        XCTAssertFalse(app.buttons["Close groups"].exists)
        unique(app.buttons.matching(identifier: "Groups · All Chats")).tap()

        let list = unique(listQuery)
        let bottom = unique(list.buttons.matching(identifier: "Automation filter 05"))
        XCTAssertFalse(bottom.isHittable, "The five-filter fixture must initially overflow this phone's list")
        var swipes = 0
        for _ in 0..<3 {
            if bottom.isHittable { break }
            list.swipeUp()
            swipes += 1
        }
        XCTAssertGreaterThan(swipes, 0)
        XCTAssertTrue(bottom.isHittable)
        bottom.tap()
        XCTAssertFalse(app.buttons["Close groups"].exists)
        unique(app.buttons.matching(identifier: "Groups · Automation filter 05")).tap()
        let selected = unique(unique(listQuery).buttons.matching(identifier: "Automation filter 05"))
        XCTAssertTrue(selected.isSelected)
        unique(app.buttons.matching(identifier: "Close groups")).tap()
        _ = unique(app.buttons.matching(identifier: "Groups · Automation filter 05"))
    }

    private func unique(_ query: XCUIElementQuery) -> XCUIElement {
        let one = NSPredicate { _, _ in query.count == 1 }
        XCTAssertEqual(
            XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: one, object: nil)], timeout: 10),
            .completed,
            "Expected exactly one matching UI element"
        )
        XCTAssertEqual(query.count, 1)
        return query.element
    }
}
