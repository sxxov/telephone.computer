import XCTest

/// The audit needs enough overlap to show every element whole while keeping short pages quick to traverse.
nonisolated final class PagingTests: XCTestCase {
    func testAPageOfShortElementsDragsAsFarAsTheLongestDrag() throws {
        let paging = try XCTUnwrap(Paging(room: 685, tallest: 120, longest: 437))
        XCTAssertEqual(paging.drag, 437)
        XCTAssertEqual(paging.overlap, 248)
    }

    func testATallElementShortensTheDragSoScreenfulsOverlapByMoreThanIt() throws {
        let paging = try XCTUnwrap(Paging(room: 685, tallest: 424, longest: 437))
        XCTAssertGreaterThan(paging.overlap, 424)
        XCTAssertEqual(paging.drag, 685 - 424 - Paging.margin)
    }

    func testAnElementThatLeavesNoRoomToDragHasNoPaging() {
        XCTAssertNil(Paging(room: 685, tallest: 685 - Paging.margin, longest: 437))
    }

    func testADragThatLeavesEveryTextOffTheTopEdgeIsKept() {
        XCTAssertEqual(Paging.findDrag(425.5, clearing: [100, 500, 900], below: 0), 425.5)
    }

    func testADragThatWouldStopATextOnTheTopEdgeIsShortenedPastIt() throws {
        let drag = try XCTUnwrap(Paging.findDrag(425.5, clearing: [100, 425.5 - 0.5], below: 0))
        XCTAssertEqual(drag, 425.5 - 3)
        XCTAssertFalse(Paging.edge.contains(425.5 - 0.5 - drag))
    }

    func testTheEdgeIsMeasuredFromTheScreensTop() {
        XCTAssertEqual(Paging.findDrag(425.5, clearing: [425.5 + 62], below: 62), 425.5 - 3)
    }

    func testADragThatCannotLeaveTheEdgeClearHasNone() {
        XCTAssertNil(Paging.findDrag(2, clearing: [1.5], below: 0))
    }

    func testAScrollingPageWithNoNavigationBarStartsAtTheSafeAreasTop() {
        let screen = CGRect(x: 0, y: 0, width: 402, height: 874)
        XCTAssertEqual(Paging.findTop(of: screen, navigationBottom: nil, safeAreaTop: 62), 62)
    }

    func testAPageStartsUnderItsNavigationBarWhereItIsLower() {
        let screen = CGRect(x: 0, y: 0, width: 402, height: 874)
        XCTAssertEqual(Paging.findTop(of: screen, navigationBottom: 116, safeAreaTop: 62), 116)
    }

    func testAPageThatFitsStartsAtTheScreensTop() {
        let screen = CGRect(x: 0, y: 0, width: 402, height: 874)
        XCTAssertEqual(Paging.findTop(of: screen, navigationBottom: nil, safeAreaTop: nil), 0)
    }

    func testAScrollingPageEndsAtTheSafeAreasBottom() {
        let screen = CGRect(x: 0, y: 0, width: 402, height: 874)
        XCTAssertEqual(Paging.findBottom(of: screen, safeAreaBottom: 674), 674)
    }

    func testAPageThatFitsEndsAtTheScreensBottom() {
        let screen = CGRect(x: 0, y: 0, width: 402, height: 874)
        XCTAssertEqual(Paging.findBottom(of: screen, safeAreaBottom: nil), 874)
    }
}
