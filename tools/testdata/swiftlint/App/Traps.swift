import Foundation

// A trap whose message quotes a value, at each mark: Dictionary(uniqueKeysWithValues:) traps on a duplicate key, and
// its message names the key.
struct Traps {
    let token: String

    func buildDictionaries(_ pairs: [(String, Int)]) throws -> [[String: Int]] {
        try [
            Dictionary(uniqueKeysWithValues: pairs), // want "A crash's message is fixed text"
            .init(uniqueKeysWithValues: pairs), // want "A crash's message is fixed text"
            [String: Int](uniqueKeysWithValues: [(token, 1), (token, 2)]), // want "A crash's message is fixed text"
            // Allowed: a duplicate kept, or refused by a combine of one's own.
            Dictionary(pairs, uniquingKeysWith: { first, _ in first }),
            Dictionary(pairs, uniquingKeysWith: { _, _ in throw Duplicate() }),
        ]
    }
}

// A key given twice.
struct Duplicate: Error {}
