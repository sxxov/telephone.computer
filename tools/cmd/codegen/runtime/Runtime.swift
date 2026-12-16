// The runtime every generated file shares: the transport, answers to come, redaction, Observed<Row> and deep links.
// Wire.swift is the codec.

import Foundation
import Synchronization

/// CoreTransport carries encoded calls to the core: the gomobile binding in the app, or a double in tests.
public protocol CoreTransport: Sendable {
    /// Hands a unary method to the core before it returns, and returns its encoded answer to come. It cannot suspend,
    /// so the order calls are submitted in is the order the core receives them, which orders the lifecycle's calls
    /// (RFC §5.5).
    func submit(_ method: String, _ request: Data) -> CoreAnswer<Data>
    /// Runs a streaming method, yielding each encoded update until the core ends it or the caller stops listening.
    func subscribe(_ method: String, _ request: Data) -> AsyncThrowingStream<Data, any Error>
}

/// CoreAnswer is the answer to come of a call already handed to the core. It is settled once, from any thread, and
/// any number of callers await it, before or after it comes. A caller whose task is cancelled still waits for it, since
/// nothing cancels a command once the core has it (RFC §5.5).
public final class CoreAnswer<Value: Sendable>: Sendable {
    private let state = Mutex(Settlement.waiting([]))

    private enum Settlement {
        case waiting([@Sendable (Result<Value, any Error>) -> Void])
        case settled(Result<Value, any Error>)
    }

    /// Makes an answer still to come, which settle gives.
    public init() {}

    /// Makes an answer that has come.
    public convenience init(_ result: Result<Value, any Error>) {
        self.init()
        settle(result)
    }

    /// Makes the answer that answer gives, which runs at once in a task of its own: a double's answer, which a test may
    /// hold back while it reads what was handed over.
    public convenience init(answering answer: @escaping @Sendable () async throws -> Value) {
        self.init()
        Task {
            do {
                settle(.success(try await answer()))
            } catch {
                settle(.failure(error))
            }
        }
    }

    /// The answer, once it has come.
    public var value: Value {
        get async throws {
            try await withCheckedThrowingContinuation { continuation in
                callWhenSettled { continuation.resume(with: $0) }
            }
        }
    }

    /// Gives the answer to everyone awaiting it. Only the first settlement counts.
    public func settle(_ result: Result<Value, any Error>) {
        let waiting: [@Sendable (Result<Value, any Error>) -> Void] = state.withLock {
            guard case .waiting(let waiting) = $0 else { return [] }
            $0 = .settled(result)
            return waiting
        }
        for use in waiting {
            use(result)
        }
    }

    /// Returns the answer transform makes of this one, once it comes. A failure passes through; transform's own fails it.
    public func map<Transformed: Sendable>(
        _ transform: @escaping @Sendable (Value) throws -> Transformed
    ) -> CoreAnswer<Transformed> {
        let transformed = CoreAnswer<Transformed>()
        callWhenSettled { result in
            transformed.settle(Result { try transform(result.get()) })
        }
        return transformed
    }

    /// use may run on whichever thread settles the answer, the core's callback thread included, so it needs nothing
    /// of the caller's.
    private func callWhenSettled(_ use: @escaping @Sendable (Result<Value, any Error>) -> Void) {
        let settled: Result<Value, any Error>? = state.withLock {
            switch $0 {
            case .waiting(let waiting):
                $0 = .waiting(waiting + [use])
                return nil
            case .settled(let result):
                return result
            }
        }
        if let settled {
            use(settled)
        }
    }
}

/// HandOffLog lists the calls a fake was handed, by method, in the order its methods were called, which is the order a
/// transport would have handed them to the core. Every copy of the fake shares it.
public final class HandOffLog: Sendable {
    private let methods = Mutex<[String]>([])

    public init() {}

    /// Records method's call as handed over now.
    func record(_ method: String) {
        methods.withLock { $0.append(method) }
    }

    /// Returns the calls handed over since the last take, oldest first, and forgets them.
    public func takeMethods() -> [String] {
        methods.withLock {
            defer { $0.removeAll() }
            return $0
        }
    }
}

/// CoreAPIError is a failure at the API boundary, never a domain outcome: those are cases of each response.
public enum CoreAPIError: Error, Equatable, Sendable {
    /// An answer, or a call of the core to the app, could not be decoded: the core and the app were built from different
    /// schemas.
    case malformed(String)
    /// A fake's closure was not set.
    case unimplemented(String)
}

/// Redacted stands in for a field that may not print, wherever a value is printed, dumped or reflected, as
/// shared/sensitive's types do on the server. Only a field declared NONE, or one that holds no text and declares
/// nothing, prints: content, credentials and identifiers do not.
public struct Redacted: CustomStringConvertible, CustomDebugStringConvertible, Sendable {
    public var description: String { redactedText }
    public var debugDescription: String { description }
}

/// Redacting is a type with fields that may not print. Its mirror shows each as Redacted, and its descriptions print
/// the mirror as Swift prints a struct, so interpolation, String(reflecting:) and dump never show them, nor does
/// printing any value that holds one.
public protocol Redacting: CustomStringConvertible, CustomDebugStringConvertible, CustomReflectable {}

extension Redacting {
    public var description: String {
        let fields = customMirror.children.map { "\($0.label ?? ""): \(String(reflecting: $0.value))" }
        return "\(Self.self)(\(fields.joined(separator: ", ")))"
    }

    public var debugDescription: String { description }
}

/// ObservedRow is a row of an observed query, identified by its key for its whole life.
public protocol ObservedRow: Identifiable, Hashable, Sendable where ID == String {
    var key: String { get }
}

extension ObservedRow {
    public var id: String { key }
}

/// ObservedResponse is an observed query's response, in the shape core.v1.RowChange describes.
public protocol ObservedResponse: Sendable {
    associatedtype Row: ObservedRow
    var snapshot: Bool { get }
    var rows: [Row] { get }
    var changes: [RowChange] { get }
}

/// Observed is one update of an observed query: the whole list, or changes to apply in order, whose inserts and
/// updates take their row from rows by index.
public enum Observed<Row: ObservedRow>: Sendable {
    case snapshot([Row])
    case changes(rows: [Row], [RowChange])

    /// Takes an update from its response, failing on a change whose row index is out of range.
    init<Response: ObservedResponse>(_ response: Response) throws where Response.Row == Row {
        if response.snapshot {
            self = .snapshot(response.rows)
            return
        }
        for change in response.changes {
            let index: UInt32? = switch change {
            case .insert(let c): c.row
            case .update(let c): c.row
            case .remove, .move: nil
            }
            if let index, Int(index) >= response.rows.count {
                throw CoreAPIError.malformed("core.v1.RowChange row")
            }
        }
        self = .changes(rows: response.rows, response.changes)
    }

    /// Applies the update to list, the list the previous updates built.
    public func apply(to list: inout [Row]) {
        switch self {
        case .snapshot(let all):
            list = all
        case .changes(let rows, let changes):
            for change in changes {
                switch change {
                case .insert(let c): list.insert(rows[Int(c.row)], at: Self.position(c.afterKey, in: list))
                case .update(let c):
                    let row = rows[Int(c.row)]
                    list[Self.index(row.key, in: list)] = row
                case .remove(let c): list.remove(at: Self.index(c.key, in: list))
                case .move(let c):
                    let row = list.remove(at: Self.index(c.key, in: list))
                    list.insert(row, at: Self.position(c.afterKey, in: list))
                }
            }
        }
    }

    static func index(_ key: String, in rows: [Row]) -> Int {
        guard let index = rows.firstIndex(where: { $0.key == key }) else {
            preconditionFailure("a change names a row the list does not hold")
        }
        return index
    }

    static func position(_ after: String, in rows: [Row]) -> Int {
        after.isEmpty ? 0 : index(after, in: rows) + 1
    }
}

extension CoreTransport {
    func unary<Request: ProtoMessage, Response: ProtoMessage>(
        _ method: String, _ request: Request, _: Response.Type
    ) async throws -> Response {
        try await handOver(method, request, Response.self).value
    }

    /// Hands a unary method to the core before it returns, and returns its decoded answer to come: how the lifecycle's
    /// calls are made, whose order of hand-off the core counts.
    func handOver<Request: ProtoMessage, Response: ProtoMessage>(
        _ method: String, _ request: Request, _: Response.Type
    ) -> CoreAnswer<Response> {
        submit(method, request.encoded()).map { answer in
            var r = ProtoReader(answer)
            return try Response(proto: &r)
        }
    }

    func observe<Request: ProtoMessage, Response: ObservedResponse & ProtoMessage>(
        _ method: String, _ request: Request, _: Response.Type
    ) -> AsyncThrowingStream<Observed<Response.Row>, any Error> {
        let updates = subscribe(method, request.encoded())
        return AsyncThrowingStream { continuation in
            let task = Task {
                do {
                    for try await update in updates {
                        var r = ProtoReader(update)
                        continuation.yield(try Observed(try Response(proto: &r)))
                    }
                    continuation.finish()
                } catch {
                    continuation.finish(throwing: error)
                }
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }
}

extension AsyncThrowingStream where Failure == any Error {
    static func failed(_ error: any Error) -> Self {
        Self { $0.finish(throwing: error) }
    }
}

/// DeepLink escapes and splits deep-link paths. A path is percent-encoded, as URL.path(percentEncoded: true) gives it.
/// A segment keeps RFC 3986's unreserved characters and encodes every other UTF-8 byte as %XX, exactly as Kotlin's
/// DeepLink does.
enum DeepLink {
    static let unreserved = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")

    static func escape(_ segment: String) -> String {
        segment.addingPercentEncoding(withAllowedCharacters: unreserved) ?? segment
    }

    static func segments(_ path: String) -> [String] {
        path.split(separator: "/").map { $0.removingPercentEncoding ?? String($0) }
    }
}
