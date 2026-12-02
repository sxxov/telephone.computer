import Foundation

/// The golden files in tools/cmd/codegen/testdata, which the Kotlin tests read too: lines of a name and its values.
/// wire.txt holds the bytes the Go core encodes, as tools/cmd/codegen/dispatch_test.go checks; deeplinks.txt holds path
/// segments, in UTF-8 hex, with their escaped form; diff.txt holds the core's diffs, as core/store/diff_test.go writes
/// them.
enum Golden {
    static func readLines(_ file: String) throws -> [[String]] {
        let url = URL(filePath: #filePath).appending(path: "../../../../../../tools/cmd/codegen/testdata/" + file)
        return try String(contentsOf: url.standardizedFileURL, encoding: .utf8).split(separator: "\n").map { line in
            line.split(separator: " ").map(String.init)
        }
    }

    static func readPairs(_ file: String) throws -> [(String, String)] {
        try readLines(file).map { ($0[0], $0[1]) }
    }

    /// A name a golden holds twice.
    struct Duplicate: Error {}

    static let wireHex = Result {
        try Dictionary(readPairs("wire.txt"), uniquingKeysWith: { _, _ in throw Duplicate() })
    }

    /// The bytes wire.txt names.
    static func readWire(_ name: String) throws -> Data { try decodeHex(wireHex.get()[name]!) }

    static func decodeHex(_ hex: String) -> Data {
        Data(
            stride(from: 0, to: hex.count, by: 2).map {
                let start = hex.index(hex.startIndex, offsetBy: $0)
                return UInt8(hex[start..<hex.index(start, offsetBy: 2)], radix: 16)!
            })
    }
}
