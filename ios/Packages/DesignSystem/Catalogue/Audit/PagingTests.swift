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
}
