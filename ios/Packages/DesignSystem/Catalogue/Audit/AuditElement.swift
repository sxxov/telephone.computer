import XCTest

/// The audit binds each issue to its native accessibility element. Frames, labels and tree positions can all change
/// when Xcode tries another text size or when the page scrolls.
@MainActor struct AuditElement {
    private let element: XCUIElement
    let frame: CGRect
    let label: String

    init(_ element: XCUIElement) throws {
        self.element = element
        let snapshot = try element.snapshot()
        frame = snapshot.frame
        label = snapshot.label
    }

    func identify() throws -> String {
        guard let identity = Self.parseIdentity(in: element.debugDescription) else {
            throw AuditError.noElementIdentity
        }
        return identity
    }

    // XCUIElement exposes its audit query's identity binding in diagnostics but has no public identity property.
    // Read the query, since the addresses shown for the element and its snapshots belong to the runner.
    nonisolated static func parseIdentity(in description: String) -> String? {
        guard let chain = description.range(of: "\nQuery chain:\n", options: .backwards) else {
            return nil
        }
        let binding =
            #/
            (?m) ^ [\h]+ (?:→|↪︎) Find:\ Descendant\ with\ identity\ binding\ to\ AX\ element\ pid:\ ([0-9]+),
            \ elementOrHash\.elementID:\ ([0-9]+(?:\.[0-9]+)?) $
            /#
        guard let match = description[chain.upperBound...].firstMatch(of: binding) else {
            return nil
        }
        return "\(match.1):\(match.2)"
    }
}
