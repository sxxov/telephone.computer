import XCTest

nonisolated final class TallyTests: XCTestCase {
    @MainActor func testAnElementCountsOnceAcrossScreenfulsWhenItsFrameAndLabelChange() {
        let tally = makeTally()
        tally.add(
            AuditFinding(rule: "textClipped", message: "Text clipped: Camera Photo"),
            at: CGRect(x: 20, y: 550, width: 250, height: 40), on: Screenful(isFirst: true, isLast: false),
            identity: "60974:4589428384.5")
        tally.add(
            AuditFinding(rule: "textClipped", message: "Text clipped: 📷 Photo"),
            at: CGRect(x: 20, y: 190, width: 250, height: 55), on: Screenful(isFirst: false, isLast: false),
            identity: "60974:4589428384.5"
        )

        XCTAssertEqual(tally.found.count, 1)
    }

    @MainActor func testDistinctElementsWithTheSameLabelBothCount() {
        let tally = makeTally()
        let finding = AuditFinding(rule: "textClipped", message: "Text clipped: Photo")
        tally.add(
            finding, at: CGRect(x: 20, y: 550, width: 250, height: 40), on: Screenful(isFirst: true, isLast: false),
            identity: "60974:4589428384.5")
        tally.add(
            finding, at: CGRect(x: 20, y: 190, width: 250, height: 55), on: Screenful(isFirst: false, isLast: false),
            identity: "60974:4589428384.6")

        XCTAssertEqual(tally.found.count, 2)
    }

    @MainActor func testTextUnderTheStatusBarCountsOnTheScreenfulThatShowsItWhole() {
        let screen = CGRect(x: 0, y: 0, width: 402, height: 874)
        let safeAreaTop: CGFloat = 62
        let tally = Tally(screen: screen, top: safeAreaTop, bottom: screen.maxY, overlap: 248)
        let finding = AuditFinding(rule: "contrast", message: "Contrast failed: A caution, and a loss")
        tally.add(
            finding, at: CGRect(x: 16, y: 26, width: 274, height: 105), on: Screenful(isFirst: false, isLast: false),
            identity: "1:2")
        XCTAssertTrue(tally.found.isEmpty)

        tally.add(
            finding, at: CGRect(x: 16, y: 300, width: 274, height: 105), on: Screenful(isFirst: false, isLast: false),
            identity: "1:2")
        XCTAssertEqual(tally.found.count, 1)
    }

    @MainActor func testTextUnderABottomBarCountsOnTheScreenfulThatShowsItWhole() {
        let screen = CGRect(x: 0, y: 0, width: 402, height: 874)
        let barTop: CGFloat = 674
        let tally = Tally(screen: screen, top: 62, bottom: barTop, overlap: 175)
        let finding = AuditFinding(rule: "contrast", message: "Contrast failed: Phone number")
        tally.add(
            finding, at: CGRect(x: 20, y: 695, width: 320, height: 59), on: Screenful(isFirst: true, isLast: false),
            identity: "1:2")
        tally.add(
            finding, at: CGRect(x: 20, y: 650, width: 320, height: 59), on: Screenful(isFirst: true, isLast: false),
            identity: "1:2")
        XCTAssertTrue(tally.found.isEmpty)

        tally.add(
            finding, at: CGRect(x: 20, y: 300, width: 320, height: 59), on: Screenful(isFirst: false, isLast: true),
            identity: "1:2")
        XCTAssertEqual(tally.found.count, 1)
    }

    @MainActor func testABottomBarsOwnControlCountsOnTheLastScreenful() {
        let screen = CGRect(x: 0, y: 0, width: 402, height: 874)
        let tally = Tally(screen: screen, top: 62, bottom: 674, overlap: 175)
        let finding = AuditFinding(rule: "contrast", message: "Contrast failed: Start again")
        let button = CGRect(x: 16, y: 690, width: 370, height: 134)
        tally.add(finding, at: button, on: Screenful(isFirst: true, isLast: false), identity: "1:3")
        XCTAssertTrue(tally.found.isEmpty)

        tally.add(finding, at: button, on: Screenful(isFirst: false, isLast: true), identity: "1:3")
        XCTAssertEqual(tally.found.count, 1)
    }

    @MainActor func testAPageThatFitsCountsWhatTheScreenShowsWhole() {
        let screen = CGRect(x: 0, y: 0, width: 402, height: 874)
        let tally = Tally(screen: screen, top: 0, bottom: screen.maxY, overlap: 437)
        let finding = AuditFinding(rule: "contrast", message: "Contrast failed: Not now")
        tally.add(
            finding, at: CGRect(x: 16, y: 774, width: 370, height: 50), on: Screenful(isFirst: true, isLast: true),
            identity: "1:4")
        tally.add(
            finding, at: CGRect(x: 16, y: 900, width: 370, height: 50), on: Screenful(isFirst: true, isLast: true),
            identity: "1:5")
        XCTAssertEqual(tally.found.count, 1)
    }

    @MainActor private func makeTally() -> Tally {
        Tally(screen: CGRect(x: 0, y: 0, width: 402, height: 874), top: 189, bottom: 874, overlap: 248)
    }
}
