import Foundation
import Testing

@testable import CoreClient

/// CoreAnswer, the answer to come of a call the transport has handed over.
struct CoreAnswerTests {
    @Test func anAnswerReachesWhoeverAwaitsItBeforeOrAfterItComes() async throws {
        let answer = CoreAnswer<Int>()
        let early = Task { try await answer.value }
        answer.settle(.success(7))
        #expect(try await early.value == 7)
        #expect(try await answer.value == 7)
    }

    @Test func onlyTheFirstSettlementCounts() async throws {
        let answer = CoreAnswer<Int>()
        answer.settle(.success(1))
        answer.settle(.failure(CoreAPIError.malformed("late")))
        #expect(try await answer.value == 1)
    }

    @Test func aFailurePassesThroughMapAndMapsOwnFailureFailsIt() async {
        let failed = CoreAnswer<Int>(.failure(CoreAPIError.malformed("core")))
        await #expect(throws: CoreAPIError.malformed("core")) { try await failed.map { $0 + 1 }.value }
        let answered = CoreAnswer<Int>(.success(1))
        await #expect(throws: CoreAPIError.malformed("map")) {
            try await answered.map { _ in throw CoreAPIError.malformed("map") }.value
        }
    }

    /// Nothing cancels a command the core has, so a cancelled caller waits for its answer, as it waited before the
    /// transport returned a handle.
    @Test func aCancelledCallerStillWaitsForTheAnswer() async throws {
        let answer = CoreAnswer<Int>()
        let waiting = Task { try await answer.value }
        waiting.cancel()
        answer.settle(.success(3))
        #expect(try await waiting.value == 3)
    }
}
