import XCTest

/// Xcode's Dynamic Type audit runs inside the app and gives each text size a fixed tenth of a second before it reads
/// the page's fonts; an app that gets no time in it, as on a loaded host, is read at the size before, and every text
/// on the screen reads as not following Dynamic Type. The catalogue app holds each size change until its page has
/// applied it. The stall keeps the app busy through that tenth at every size, so the race happens on every run.
nonisolated final class AuditTextSizeTests: XCTestCase {
    @MainActor func testABusyAppIsReadAtEachTextSize() throws {
        let variant = try XCTUnwrap(Variant.all.first { $0.text == .accessibility5 })
        let app = AccessibilityAuditTests.makeApp("Callout", in: variant, stall: 0.15)
        app.launch()
        let scroll = app.scrollViews.firstMatch
        XCTAssertTrue(scroll.waitForExistence(timeout: 60))
        try AccessibilityAuditTests.waitUntilShown(scroll)
        var found: [String] = []
        try app.performAccessibilityAudit(for: .dynamicType) { issue in
            found.append("\(issue.compactDescription): \(issue.element?.label ?? "no element")")
            return true
        }
        XCTAssertEqual(found, [])
    }
}
