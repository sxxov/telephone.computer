import Foundation
import Synchronization
import Testing

@testable import CoreClient

/// RecordingTransport records each call as it is submitted, as GoCoreTransport reaches the core's Call, and answers
/// each with an empty message once the test lets it.
private final class RecordingTransport: CoreTransport {
    let submitted = Mutex<[String]>([])
    let answers = Mutex<[CoreAnswer<Data>]>([])

    func submit(_ method: String, _ request: Data) -> CoreAnswer<Data> {
        let answer = CoreAnswer<Data>()
        submitted.withLock { $0.append(String(method.split(separator: "/").last ?? "")) }
        answers.withLock { $0.append(answer) }
        return answer
    }

    func subscribe(_ method: String, _ request: Data) -> AsyncThrowingStream<Data, any Error> {
        AsyncThrowingStream { $0.finish() }
    }

    func answerAll() {
        for answer in answers.withLock({ $0 }) {
            answer.settle(.success(Data()))
        }
    }
}

/// The lifecycle client hands each call to the transport before its method returns: the core orders these calls by
/// when it receives them, so a Background the caller sends before a Foreground must reach the core first.
@MainActor
struct LifecycleServiceClientTests {
    @Test func aLifecycleCallReachesTheTransportBeforeItsMethodReturns() async throws {
        let transport = RecordingTransport()
        let lifecycle: any LifecycleService = LifecycleServiceClient(transport: transport)

        let background = lifecycle.background(BackgroundRequest(deadline: nil))
        #expect(transport.submitted.withLock { $0 } == ["Background"])
        let foreground = lifecycle.foreground()
        #expect(transport.submitted.withLock { $0 } == ["Background", "Foreground"])

        transport.answerAll()
        try await background.value
        try await foreground.value
    }
}
