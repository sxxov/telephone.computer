import Foundation
import Testing

@testable import CoreClient

struct FakeCoreAPITests {
    @Test func theFakeFailsUntilAClosureIsSet() async throws {
        var fake = FakeCoreAPI()
        await #expect(throws: CoreAPIError.unimplemented("start")) { try await fake.start(StartRequest()) }
        fake.onSend = { _ in .queued(.init(key: "k")) }
        #expect(try await fake.send(SendRequest()) == .queued(.init(key: "k")))
    }
}
