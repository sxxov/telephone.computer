import Foundation
import Testing

@testable import CoreClient

struct FakeCoreAPITests {
    @Test func theFakeFailsUntilAClosureIsSet() async throws {
        var fake = FakeCoreAPI()
        await #expect(throws: CoreAPIError.unimplemented("send")) { try await fake.send(SendRequest()) }
        fake.onSend = { _ in .queued(.init(key: "k")) }
        #expect(try await fake.send(SendRequest()) == .queued(.init(key: "k")))
    }

    @Test func theLifecycleFakeFailsUntilAClosureIsSet() async throws {
        var fake = FakeLifecycleService()
        await #expect(throws: CoreAPIError.unimplemented("start")) {
            try await fake.start(StartRequest(process: .app)).value
        }
        fake.onForeground = {}
        try await fake.foreground().value
    }
}
