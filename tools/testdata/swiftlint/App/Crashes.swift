import Foundation

// A crash's message made of a value, outside the feature modules, at each mark: the rule holds in the app and every
// package. A comment may still say fatalError("\(token)"), and a string may hold "precondition(".
struct Crashes {
    let token: String
    let tokens: [String]

    func crash(_ flag: Bool) {
        fatalError("session \(token)") // want "^A crash's message is fixed text, so no secret.* \(crash_message\)$"
        fatalError(token) // want "fixed text"
        fatalError("session " + token) // want "fixed text"
        fatalError(String(describing: self)) // want "fixed text"
        Swift.fatalError("\(token)") // want "fixed text"
        `fatalError`("\(token)") // want "fixed text"
        fatalError(#"\#(token)"#) // want "fixed text"
        fatalError("\(token)" // want "fixed text"
        )
        preconditionFailure("session \(token)") // want "fixed text"
        assertionFailure(token) // want "fixed text"
        precondition(flag, "session \(token)") // want "fixed text"
        precondition(tokens.isEmpty, token) // want "fixed text"
        precondition(tokens.contains(where: { $0 == "a, b" }), "session \(token)") // want "fixed text"
        precondition(flag, "session " + token) // want "fixed text"
        Swift.precondition(flag, "\(token)") // want "fixed text"
        precondition( // want "fixed text"
            flag,
            "\(token)"
        )
        assert(flag, "session \(token)") // want "fixed text"
        assert(flag, token) // want "fixed text"
        let crasher: (String) -> Never = { fatalError($0) } // want "fixed text"
        _ = crasher
        let failing = Swift.assertionFailure // want "fixed text"
        _ = failing
        NSException(name: .genericException, reason: token, userInfo: nil).raise() // want "fixed text"

        // Reported though fixed, since the rule reads no deeper: a condition nested in four brackets.
        precondition(tokens.map { [([$0.count])] }.isEmpty, "the session is gone") // want "fixed text"
    }

    func allowed(_ flag: Bool) {
        // Allowed: no message, fixed text, an escaped backslash before a parenthesis, a condition that interpolates,
        // file and line, a method of that name on a value or declared, and an argument label.
        fatalError()
        fatalError("init(coder:) has not been implemented")
        fatalError("a \\(literal) backslash")
        fatalError("the session is gone", file: #file, line: #line)
        fatalError(
            "the session is gone"
        )
        preconditionFailure()
        preconditionFailure("the session is gone")
        assertionFailure()
        assertionFailure("the session is \"gone\"")
        precondition(flag)
        precondition(flag, "the session is gone")
        precondition(tokens.contains(where: { $0 == "a, b" }), "the session is gone, again")
        precondition(tokens.map { [($0.count)] }.isEmpty, "the session is gone") // the deepest the rule reads
        precondition(token != "\(tokens.count)", "the session is gone")
        precondition(
            flag,
            "the session is gone"
        )
        assert(flag)
        assert(flag, "the session is gone")
        checker.assert(flag)
        checker.configure(fatalError: true)
        _ = "precondition(flag, \"\\(token)\")"
    }

    let checker = Checker()
}

// Checker is any value with methods named assert and configure.
struct Checker {
    func assert(_: Bool) {}

    func configure(fatalError: Bool) {}
}
