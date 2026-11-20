import CoreGraphics
import Testing

@testable import DesignSystem

/// A drag on the reply sheet's head (SU-3): the sheet shrinks to its small size first, and the same drag then scrolls
/// its options back, and one that goes on past both collapses it. The board's last ReplySheet sample draws the shrunk
/// sheet.
struct SheetDragTests {
    @Test func aDragDownShrinksTheSheetThenScrollsItsOptions() {
        let drag = SheetDrag(height: 300, small: 120)
        let short = drag.split(100)
        #expect(short.height == 200)
        #expect(short.rest == 0)
        let long = drag.split(250)
        #expect(long.height == 120)
        #expect(long.rest == 70)
    }

    @Test func aDragPastTheSmallSizeAndTheCollapseDistanceCollapsesTheSheet() {
        let drag = SheetDrag(height: 300, small: 120)
        // Only shrinking it, or not yet the distance in all: still a sheet.
        #expect(!drag.collapses(180, scrolled: 0))
        #expect(!drag.collapses(Tokens.Layout.sheetCollapseDrag - 1, scrolled: 0))
        #expect(drag.collapses(Tokens.Layout.sheetCollapseDrag, scrolled: 0))
        // Options scrolled 400 points take the drag back to their top first.
        #expect(!drag.collapses(500, scrolled: 400))
        #expect(drag.collapses(600, scrolled: 400))
        // A sheet already at its small size still needs the distance in all.
        let small = SheetDrag(height: 120, small: 120)
        #expect(!small.collapses(50, scrolled: 0))
        #expect(small.collapses(Tokens.Layout.sheetCollapseDrag, scrolled: 0))
        // A drag up never does.
        #expect(!drag.collapses(-Tokens.Layout.sheetCollapseDrag, scrolled: 0))
    }

    @Test func aDragUpGivesTheSheetItsHeightBack() {
        let split = SheetDrag(height: 120, small: 120).split(-80)
        #expect(split.height == 200)
        #expect(split.rest == 0)
    }
}
