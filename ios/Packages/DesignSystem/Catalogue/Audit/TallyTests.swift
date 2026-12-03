import XCTest

nonisolated final class TallyTests: XCTestCase {
    @MainActor func testAnElementCountsOnceAcrossScreenfulsWhenItsFrameAndLabelChange() {
        let tally = makeTally()
        tally.add(
            AuditFinding(rule: "textClipped", message: "Text clipped: Camera Photo"),
            at: CGRect(x: 20, y: 550, width: 250, height: 40), first: true, identity: "60974:4589428384.5")
        tally.add(
            AuditFinding(rule: "textClipped", message: "Text clipped: 📷 Photo"),
            at: CGRect(x: 20, y: 190, width: 250, height: 55), first: false, identity: "60974:4589428384.5")

        XCTAssertEqual(tally.found.count, 1)
    }

    @MainActor func testDistinctElementsWithTheSameLabelBothCount() {
        let tally = makeTally()
        let finding = AuditFinding(rule: "textClipped", message: "Text clipped: Photo")
        tally.add(
            finding, at: CGRect(x: 20, y: 550, width: 250, height: 40), first: true, identity: "60974:4589428384.5")
        tally.add(
            finding, at: CGRect(x: 20, y: 190, width: 250, height: 55), first: false, identity: "60974:4589428384.6")

        XCTAssertEqual(tally.found.count, 2)
    }

    @MainActor func testTextUnderTheStatusBarCountsOnTheScreenfulThatShowsItWhole() {
        let screen = CGRect(x: 0, y: 0, width: 402, height: 874)
        let top = Paging.findTop(of: screen, navigationBottom: nil, safeAreaTop: 62)
        let tally = Tally(screen: screen, bar: top, overlap: 248)
        let finding = AuditFinding(rule: "contrast", message: "Contrast failed: A caution, and a loss")
        tally.add(finding, at: CGRect(x: 16, y: 26, width: 274, height: 105), first: false, identity: "1:2")
        XCTAssertTrue(tally.found.isEmpty)

        tally.add(finding, at: CGRect(x: 16, y: 300, width: 274, height: 105), first: false, identity: "1:2")
        XCTAssertEqual(tally.found.count, 1)
    }

    @MainActor private func makeTally() -> Tally {
        Tally(screen: CGRect(x: 0, y: 0, width: 402, height: 874), bar: 189, overlap: 248)
    }
}
