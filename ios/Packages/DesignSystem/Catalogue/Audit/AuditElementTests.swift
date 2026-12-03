import XCTest

nonisolated final class AuditElementTests: XCTestCase {
    func testIdentityComesFromTheQueryBinding() {
        let description = """
            Attributes: StaticText, 0x10785f700, {{80.0, 272.0}, {248.7, 38.0}}, label: 'Photo'
            Query chain:
             →Find: Target Application 'computer.telephone.catalogue'
              ↪︎Find: Descendant with identity binding to AX element pid: 60974, elementOrHash.elementID: 4589428384.5
                Output: {
                  StaticText, 0x104a4d400, {{80.0, 272.0}, {248.7, 38.0}}, label: 'Photo'
                }
            """
        XCTAssertEqual(AuditElement.parseIdentity(in: description), "60974:4589428384.5")
    }

    func testASnapshotAddressDoesNotIdentifyTheElement() {
        XCTAssertNil(AuditElement.parseIdentity(in: "Attributes: StaticText, 0x10785f700, label: 'Photo'"))
    }
}
