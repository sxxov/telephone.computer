// The runtime every generated file shares: the transport, redaction, Observed<Row> and deep links. Wire.swift is the
// codec.

import Foundation

/// CoreTransport carries encoded calls to the core: the gomobile binding in the app, or a double in tests.
public protocol CoreTransport: Sendable {
    /// Runs a unary method and returns its encoded answer.
    func call(_ method: String, _ request: Data) async throws -> Data
    /// Runs a streaming method, yielding each encoded update until the core ends it or the caller stops listening.
    func subscribe(_ method: String, _ request: Data) -> AsyncThrowingStream<Data, any Error>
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
        var r = ProtoReader(try await call(method, request.encoded()))
        return try Response(proto: &r)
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
