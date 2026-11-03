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

    /// host answers the core's platform host calls: a procedure name and protobuf bytes in, the answer's bytes out. The
    /// core calls it from its own threads, and it may block.
    public init(host: @escaping @Sendable (String, Data) throws -> Data) {
        guard let core = ApiCore(Host(host)) else { preconditionFailure("NewCore always returns a core") }
        self.core = core
    }

    public func call(_ method: String, _ request: Data) async throws -> Data {
        try await withCheckedThrowingContinuation { continuation in
            core.call(method, request: request, sink: Answer(continuation))
        }
    }

    public func subscribe(_ method: String, _ request: Data) -> AsyncThrowingStream<Data, any Error> {
        AsyncThrowingStream { continuation in
            nonisolated(unsafe) let subscription = core.subscribe(method, request: request, sink: Updates(continuation))
            continuation.onTermination = { _ in subscription?.cancel() }
        }
    }
}

/// owned copies bytes the core passed, which gomobile lends without copying until that call returns (RFC §5.5). No
/// bytes is an empty answer.
private func owned(_ lent: Data?) -> Data {
    lent.map { $0.withUnsafeBytes { Data($0) } } ?? Data()
}

/// Answer resumes a call with its one answer.
private final class Answer: NSObject, ApiSinkProtocol, Sendable {
    private let continuation: CheckedContinuation<Data, any Error>
    // The core calls next, then done, from one goroutine, which may change OS threads between the two, so done must
    // see what next wrote.
    private let answer = Mutex(Data())

    init(_ continuation: CheckedContinuation<Data, any Error>) {
        self.continuation = continuation
    }

    func next(_ answer: Data?) {
        let copy = owned(answer)
        self.answer.withLock { $0 = copy }
    }

    func done(_ err: (any Error)?) {
        if let err {
            continuation.resume(throwing: err)
        } else {
            continuation.resume(returning: answer.withLock { $0 })
        }
    }
}

/// Updates yields a subscription's answers to its stream, which buffers them until the caller reads.
private final class Updates: NSObject, ApiSinkProtocol, Sendable {
    private let continuation: AsyncThrowingStream<Data, any Error>.Continuation

    init(_ continuation: AsyncThrowingStream<Data, any Error>.Continuation) {
        self.continuation = continuation
    }

    func next(_ answer: Data?) {
        continuation.yield(owned(answer))
    }

    func done(_ err: (any Error)?) {
        continuation.finish(throwing: err)
    }
}

/// Host hands the core's platform host calls to the app's closure.
private final class Host: NSObject, ApiPlatformHostProtocol, Sendable {
    private let answer: @Sendable (String, Data) throws -> Data

    init(_ answer: @escaping @Sendable (String, Data) throws -> Data) {
        self.answer = answer
    }

    func call(_ method: String?, request: Data?) throws -> Data {
        try answer(method ?? "", owned(request))
    }
}
