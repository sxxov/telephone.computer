import Core
import CoreClient
import Foundation
import Synchronization

/// GoCoreTransport is the app's CoreTransport: it carries each call into the Go core that Core.xcframework binds
/// (core/api). The app creates one at process start, in App.init, and gives it to CoreAPIClient.
public final class GoCoreTransport: CoreTransport, Sendable {
    // gomobile's proxies hold references to Go objects, which any thread may call: the core here, and each subscription
    // that a stream's termination cancels.
    private nonisolated(unsafe) let core: ApiCore

    /// host answers the core's platform host calls. The core calls it from its own threads, and it may block.
    public init(host: any PlatformHost) {
        guard let core = ApiCore(Host(host)) else { preconditionFailure("NewCore always returns a core") }
        self.core = core
    }

    /// submit calls the core on the caller's thread. The core only copies the request, counts a lifecycle call and
    /// starts the call's goroutine before it returns (RFC §5.5), so no app thread waits on it.
    public func submit(_ method: String, _ request: Data) -> CoreAnswer<Data> {
        let answer = CoreAnswer<Data>()
        core.call(method, request: request, sink: AnswerSink(answer))
        return answer
    }

    public func subscribe(_ method: String, _ request: Data) -> AsyncThrowingStream<Data, any Error> {
        AsyncThrowingStream { continuation in
            nonisolated(unsafe) let subscription = core.subscribe(method, request: request, sink: Updates(continuation))
            continuation.onTermination = { _ in subscription?.cancel() }
        }
    }
}

/// gomobile lends the core's bytes without copying them, and only until the call returns (RFC §5.5), so they are
/// copied before they are kept. No bytes is an empty answer.
private func copyLent(_ lent: Data?) -> Data {
    lent.map { $0.withUnsafeBytes { Data($0) } } ?? Data()
}

/// AnswerSink settles a call's answer with the one answer the core gives.
private final class AnswerSink: NSObject, ApiSinkProtocol, Sendable {
    private let answer: CoreAnswer<Data>
    // The core calls receive, then finish, from one goroutine, which may change OS threads between the two, so finish
    // must see what receive wrote.
    private let received = Mutex(Data())

    init(_ answer: CoreAnswer<Data>) {
        self.answer = answer
    }

    func receive(_ answer: Data?) {
        let copy = copyLent(answer)
        received.withLock { $0 = copy }
    }

    func finish(_ err: (any Error)?) {
        if let err {
            answer.settle(.failure(err))
        } else {
            answer.settle(.success(received.withLock { $0 }))
        }
    }
}

/// Updates yields a subscription's answers to its stream, which buffers them until the caller reads.
private final class Updates: NSObject, ApiSinkProtocol, Sendable {
    private let continuation: AsyncThrowingStream<Data, any Error>.Continuation

    init(_ continuation: AsyncThrowingStream<Data, any Error>.Continuation) {
        self.continuation = continuation
    }

    func receive(_ answer: Data?) {
        continuation.yield(copyLent(answer))
    }

    func finish(_ err: (any Error)?) {
        continuation.finish(throwing: err)
    }
}

/// Host hands the core's platform host calls to the app's PlatformHost, through its generated dispatcher.
private final class Host: NSObject, ApiPlatformHostProtocol, Sendable {
    private let host: any PlatformHost

    init(_ host: any PlatformHost) {
        self.host = host
    }

    func call(_ method: String?, request: Data?) throws -> Data {
        try host.answer(method ?? "", copyLent(request))
    }
}
