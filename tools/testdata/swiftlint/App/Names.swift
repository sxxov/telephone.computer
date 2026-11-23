import Foundation
import SwiftUI
import Testing
import UIKit
import XCTest
import func Darwin.sqrt

// A function's name begins with a verb from tools/lint/verbs.txt, a name that asks a yes/no question returns a Bool,
// and no free function is a bare xOf, at each mark; an exemption's near miss is reported too.
struct Names {
    func chat() -> String { "" } // want "begins with a verb"
    func getChat() -> String { "" } // want "begins with a verb"
    func handle(_ event: String) {} // want "begins with a verb"
    func sender() -> String { "" } // want "begins with a verb"
    static func sample() -> Names { Names() } // want "begins with a verb"
    @MainActor private func label() -> Text { Text("") } // want "begins with a verb"
    func row(_ index: Int) -> some Shape { Rectangle() } // want "begins with a verb"
    func isOpen() -> Int { 0 } // want "returns a Bool"
    func matches(_ other: Names) -> Bool? { nil } // want "returns a Bool"
    func hasRows() async throws -> [Bool] { [] } // want "returns a Bool"
    func countOf(_ rows: [Int]) -> Int { rows.count }

    // Near misses of the names a protocol gives: another label, or a test that takes something.
    func next(_ item: Int) {} // want "begins with a verb"
    func path(to rect: CGRect) -> Path { Path(rect) } // want "begins with a verb"
    func testShard(_ shard: Int) {} // want "begins with a verb"

    // Allowed: a verb, alone or before more words, as a scroll view delegate's name begins with scroll; a question
    // that returns a Bool, through generics, effects and nested brackets; a function that returns a view; and a name
    // a protocol gives.
    func send(_ text: String) {}
    func sendAll() {}
    func scrollViewDidScroll(_ scrollView: UIScrollView) {}
    func parseID(_ text: String) -> Int { 0 }
    func isOpen(_ flag: Bool) -> Bool { flag }
    func matches(_ other: Names) -> Bool { true }
    func applies<T: Equatable>(_ first: T, to second: T) async throws -> Bool { first == second }
    func canSend(_ check: ((Int) -> (String, Int)) -> Void) -> Bool { true }
    @ViewBuilder
    func row(_ index: Int, placeholder: Bool = false) -> some View { Text("") }
    func sizeThatFits(_ size: CGSize) -> CGSize { size }
    func path(in rect: CGRect) -> Path { Path(rect) }
    func next(_ answer: Data?) {}
    func done(_ err: (any Error)?) {}
}

// An override is named by its superclass, and XCTest runs a method named test and more that takes nothing.
final class NamesCell: UICollectionViewCell {
    override func layoutSubviews() {}
    override public func prepareForReuse() {}
    func cell() {} // want "begins with a verb"
}

final class NamesTests: XCTestCase {
    func testAChatOpens() {}
    @MainActor func testShard() {}
}

// A Swift Testing test is named for the behaviour it holds; a free function beside it is not a test.
@Test func aChatOpens() {}

@Test("A chat opens on the main actor") @MainActor func aChatOpensOnTheMainActor() {}

@Test(arguments: [1, 2])
func eachCountOpens(count: Int) {}

func chatOpens() {} // want "begins with a verb"

// A free function named xOf, at each mark, though it begins with a verb; a method may end in Of, as its type says
// what it is of (countOf, above).
func countOf(_ rows: [Int]) -> Int { rows.count } // want "bare xOf"
private func chatOf(_ id: String) -> String { id } // want "begins with a verb" // want "bare xOf"
@MainActor
func readOf(_ id: String) -> String { id } // want "bare xOf"

// Allowed: a name in a comment, func chat(), or in a string, and a function another module declares (above).
let named = "func chat() {}"
