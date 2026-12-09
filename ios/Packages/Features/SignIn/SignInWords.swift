import Foundation

/// SignInWords holds what the sign-in screen says. The terms line, "Signing in…" and the missing-Google line are v1's
/// approved words.
enum SignInWords {
    static let google = "Continue with Google"
    static let dev = "Sign in as dev"
    static let signingIn = "Signing in…"
    static let googleUnavailable = "Google is not available in this build."
    static let refused = "We couldn't sign you in. Please try again."
    static let unreachable = "We can't reach telephone. Check your connection and try again."

    /// Why the last attempt failed, or nil while nothing has.
    static func readFailure(_ state: SignInModel.State) -> String? {
        switch state {
        case .refused: refused
        case .unreachable: unreachable
        case .idle, .signingIn: nil
        }
    }

    /// "By continuing you agree to the Terms of Service and Privacy Policy.", both pages as links. Each link's words
    /// are tied, so one never breaks across lines, and "and" is tied to the second, so a wrapped line breaks before it
    /// and never leaves "Policy." alone. Without pages the sentence is the same, for the room it takes.
    static func makeTerms(_ legal: SignInLegal?) -> AttributedString {
        var terms = AttributedString(bindWords("Terms of Service"))
        var privacy = AttributedString(bindWords("Privacy Policy"))
        terms.link = legal?.terms
        privacy.link = legal?.privacy
        terms.underlineStyle = .single
        privacy.underlineStyle = .single
        return AttributedString("By continuing you agree to the ") + terms + AttributedString(" and\u{00A0}") + privacy
            + AttributedString(".")
    }

    private static func bindWords(_ words: String) -> String {
        words.replacingOccurrences(of: " ", with: "\u{00A0}")
    }
}
