import CoreGraphics
import Testing

@testable import DesignSystem

/// A drag on the reply sheet's head (SU-3): the sheet shrinks to its small size first, and the same drag then scrolls
/// its options back. The board's last ReplySheet sample draws the shrunk sheet.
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

    @Test func aDragUpGivesTheSheetItsHeightBack() {
        let split = SheetDrag(height: 120, small: 120).split(-80)
        #expect(split.height == 200)
        #expect(split.rest == 0)
    }
}
