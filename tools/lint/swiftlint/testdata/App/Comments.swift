import Foundation

// A comment that says what rather than why, at each mark: a ticket's id, a status, and a value the code under it
// states.
struct Comments {
    // Sends once V2-12 lands. // want "names no ticket"
    /// Kept as it is until O-9 is decided. // want "names no ticket"
    let sends = true

    // Not built yet: the retry. // want "states no status"
    // The owner has yet to confirm the size. // want "states no status"
    // For now the list is fixed. // want "states no status"
    // Waits for proposal 0031. // want "states no status"
    let list = [1]

    // Waits 300 ms between sends. // want "never a value"
    let pause = Duration.milliseconds(300)

    /// The name, "Telephone", on the home screen. // want "never a value"
    /// It reads under the icon.
    let name = "Telephone"

    // A scale of 1.5, as below. // want "never a value"
    let scale = 1.5 // a trailing comment is no line of its own

    /// The display's full 120 frames a second, on the line after the declaration. // want "never a value"
    /// "You", in the person's own words. // want "never a value"
    var rate: (Int, String) {
        (120, "You")
    }

    // Allowed: a ticket's word in prose, a range, a version, and a bare citation of a locked decision or the spec:
    // V2 of the format, pages 3-4, C12, RFC 9.2, CH-4.
    let format = 2

    // Allowed: a count said once, 3 tries, and the reason for a value: a screen's worth of rows.
    let tries = 3
    let page = 50

    // Allowed: 20 in a comment, but not in the two lines under it, and a number only a later line holds: 40.
    let other = 21
    let another = 22
    let later = 40 * 2
}
