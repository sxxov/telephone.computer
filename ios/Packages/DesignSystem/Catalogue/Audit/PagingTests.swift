import XCTest

/// How the audit pages down a page: two screenfuls overlap by more than the page's tallest element, and a page of short
/// elements pages as it did. The numbers are an iPhone 17's board page: 685 pt under a large-title bar, and half its
/// 874 pt scroll view, the drag before. XCTest, as a UI test bundle has no Swift Testing, and nonisolated, as
/// XCTestCase is.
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
}
