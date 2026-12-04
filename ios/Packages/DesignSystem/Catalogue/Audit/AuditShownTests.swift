import UIKit
import XCTest

/// The audit measures a page only once the app shows it at the screen's size. On a loaded host a launch can return
/// before SpringBoard zooms the app's window in, and every frame then reads a third of its size; an activation returns
/// while its zoom still runs, which puts the page under that transform on every run.
nonisolated final class AuditShownTests: XCTestCase {
    @MainActor func testAPageZoomingInIsMeasuredAtTheScreensSize() throws {
        let app = AccessibilityAuditTests.makeApp("Bubble", in: Variant.all[0])
        app.launch()
        XCUIDevice.shared.press(.home)
        app.activate()
        let scroll = app.scrollViews.firstMatch
        try AccessibilityAuditTests.waitUntilShown(scroll)
        XCTAssertEqual(scroll.frame, try AccessibilityAuditTests.readScreenBounds())
    }
}
