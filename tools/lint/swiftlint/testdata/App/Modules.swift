import Foundation

// A module's name spaced from its dot, or on the line before it, at each mark: Swift reads both as Swift.print. Each
// finding is at the name the module gives.
struct Modules {
    let token: String

    func report(_ tokens: [String]) {
        Swift .print(token) // want "prints and logs nothing"
        Swift
            .print(token) // want "prints and logs nothing"
        Swift
            .dump(self) // want "prints and logs nothing"
        Foundation
            .NSLog("%@", token) // want "prints and logs nothing"
        _ = token.withCString { Darwin .write(2, $0, strlen($0)) } // want "prints and logs nothing"
        tokens.forEach(Swift .debugPrint) // want "prints and logs nothing"
        Swift
            .fatalError("\(token)") // want "A crash's message is fixed text"
        Swift .precondition(tokens.isEmpty, "\(token)") // want "A crash's message is fixed text"

        // Allowed: a fixed message through Swift, on two lines.
        Swift
            .precondition(tokens.isEmpty, "the session is gone")
    }

    func reportThroughOtherModules(_ tokens: [String]) {
        // NSLog after any module's dot, or any value's: no value has a method of that name.
        UIKit.NSLog("%@", token) // want "prints and logs nothing"
        UIKit
            .NSLog("%@", token) // want "prints and logs nothing"
        _ = tokens.map(UIKit.NSLogv) // want "prints and logs nothing"
    }

    func reportInComments() {
        // A comment between a module's name and its dot.
        Swift // a note
            .print(token) // want "prints and logs nothing"
        Swift /* a note */ .print(token) // want "prints and logs nothing"
        Swift // a note
            // and another
            .dump(self) // want "prints and logs nothing"
        Swift /* a note */
            .fatalError("\(token)") // want "A crash's message is fixed text"
    }
}
