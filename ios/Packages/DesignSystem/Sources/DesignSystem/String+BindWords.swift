import Foundation

extension String {
    /// The words with every space made a no-break space, so a line never breaks between them.
    public func bindWords() -> String {
        replacing(" ", with: "\u{00A0}")
    }
}
