import Foundation
import Testing

@testable import CoreClient

/// The golden files in tools/codegen/testdata, which the Kotlin tests read too: lines of a name and its values.
/// wire.txt holds the bytes the Go core encodes, as tools/codegen/dispatch_test.go checks; deeplinks.txt holds path
/// segments, in UTF-8 hex, with their escaped form; diff.txt holds the core's diffs, as core/store/diff_test.go writes
/// them.
enum Golden {
    static func lines(_ file: String) throws -> [[String]] {
        let url = URL(filePath: #filePath).appending(path: "../../../../../../tools/codegen/testdata/" + file)
        return try String(contentsOf: url.standardizedFileURL, encoding: .utf8).split(separator: "\n").map { line in
            line.split(separator: " ").map(String.init)
        }
    }

    static func pairs(_ file: String) throws -> [(String, String)] {
        try lines(file).map { ($0[0], $0[1]) }
    }

    /// A name a golden holds twice.
    struct Duplicate: Error {}

    static let wireHex = Result { try Dictionary(pairs("wire.txt"), uniquingKeysWith: { _, _ in throw Duplicate() }) }

    /// The bytes wire.txt names.
    static func wire(_ name: String) throws -> Data { try bytes(wireHex.get()[name]!) }

    static func bytes(_ hex: String) -> Data {
        Data(
            stride(from: 0, to: hex.count, by: 2).map {
                let start = hex.index(hex.startIndex, offsetBy: $0)
                return UInt8(hex[start..<hex.index(start, offsetBy: 2)], radix: 16)!
            })
    }
}

struct Transport: CoreTransport {
    func call(_ method: String, _ request: Data) async throws -> Data {
        var reader = ProtoReader(request)
        let send = try SendRequest(proto: &reader)
        #expect(method == "/core.v1.ChatService/Send" && send.text == "hi")
        return try Golden.wire("refused")
    }

    func subscribe(_ method: String, _ request: Data) -> AsyncThrowingStream<Data, any Error> {
        AsyncThrowingStream {
            $0.yield(with: Result { try Golden.wire("changes") })
            $0.finish()
        }
    }
}

@Test func sendDecodesTheCoresAnswer() async throws {
    let client = CoreAPIClient(transport: Transport())
    #expect(try await client.send(SendRequest(chatKey: "c", text: "hi")) == .refused(.init(reason: .tooLong)))
    #expect(try SendResponse.refused(.init(reason: .tooLong)).encoded() == Golden.wire("refused"))
}

/// The golden's update inserts "a" after "b", then removes "b": only applied in order does it leave just "a".
@Test func observedChangesApplyInOrder() async throws {
    let row = TimelineRow(
        key: "b", sentAt: Date(), status: .read, quote: .empty, memory: .noMemoryMark, run: .alone,
        summary: MessageSummary(mediaKind: .noMediaKind))
    var rows = [row]
    for try await update in CoreAPIClient(transport: Transport()).observeTimeline(.init(chatKey: "c")) {
        update.apply(to: &rows)
    }
    #expect(rows.map(\.key) == ["a"])
    #expect(rows[0].senderName == "A" && rows[0].fromMe && rows[0].status == .sent)
    #expect(rows[0].sentAt == Date(timeIntervalSince1970: 1234 + 5e-9))
}

/// Each of the core's diffs in the golden, applied to the rows before, gives the rows after: the core's Diff is held to
/// this apply, the one the screens use.
@Test func eachDiffOfTheCoreTurnsTheRowsBeforeIntoTheRowsAfter() throws {
    func decoded(_ hex: String) throws -> ObserveTimelineResponse {
        var reader = ProtoReader(Golden.bytes(hex))
        return try ObserveTimelineResponse(proto: &reader)
    }
    let cases = try Golden.lines("diff.txt")
    #expect(!cases.isEmpty)
    for fields in cases {
        var rows = try decoded(fields[1]).rows
        try Observed(decoded(fields[2])).apply(to: &rows)
        #expect(try rows == decoded(fields[3]).rows, "\(fields[0])")
    }
}

/// The golden's stream is two messages after their lengths, as Go's protodelim writes them: the changes update, then
/// the time zone answer. A stream cut short of its last length fails.
@Test func aDelimitedStreamSplitsIntoItsMessages() throws {
    let stream = try Golden.wire("delimited")
    #expect(try delimited(stream) == [Golden.wire("changes"), Golden.wire("time_zone")])
    #expect(throws: CoreAPIError.malformed("length")) { try delimited(stream.dropLast()) }
}

@Test func aChangeOutsideTheRowsFailsDecoding() {
    let response = ObserveTimelineResponse(changes: [.update(.init(row: 0))])
    #expect(throws: CoreAPIError.malformed("core.v1.RowChange row")) { try Observed(response) }
}

@Test func aMissingEnumOrCaseFailsDecoding() throws {
    var missingReason = try ProtoReader(Golden.wire("refused_no_reason"))
    #expect(throws: CoreAPIError.malformed("missing core.v1.SendResponse.Refused.reason")) {
        try SendResponse(proto: &missingReason)
    }
    var unknownReason = try ProtoReader(Golden.wire("refused_unknown_reason"))
    #expect(throws: CoreAPIError.self) { try SendResponse(proto: &unknownReason) }
    var empty = ProtoReader(Data())
    #expect(throws: CoreAPIError.self) { try SendResponse(proto: &empty) }
}

/// An optional message the core leaves out decodes as nil and writes nothing.
@Test func aChatWithNoActivityDecodesWithNoTime() throws {
    var reader = try ProtoReader(Golden.wire("inbox_row_no_activity"))
    let row = try InboxRow(proto: &reader)
    #expect(row.lastActivityAt == nil)
    #expect(row.key == "a")
    #expect(try row.encoded() == Golden.wire("inbox_row_no_activity"))
}

@Test func routesRoundTripThroughDeepLinks() throws {
    let conversation = Route.conversation(.init(chatKey: "a b/c"))
    #expect(conversation.deepLink == "/chats/a%20b%2Fc")
    #expect(Route(deepLink: conversation.deepLink) == conversation)
    #expect(Route(deepLink: "/chats") == .chats)
    #expect(Route(deepLink: "/settings") == nil)
    var reader = ProtoReader(Route.chats.encoded())
    #expect(try Route(proto: &reader) == .chats)
}

@Test func deepLinkSegmentsEscapeAsTheGoldenSays() throws {
    for (hex, escaped) in try Golden.pairs("deeplinks.txt") {
        let segment = try #require(String(bytes: Golden.bytes(hex), encoding: .utf8))
        #expect(DeepLink.escape(segment) == escaped)
        #expect(DeepLink.segments("/x/" + escaped) == ["x", segment])
    }
}

/// The app answers the core's calls through the generated dispatcher: it decodes the core's request, calls the host and
/// encodes its answer as the Go client decodes it. A method it does not know fails, as does an unset closure.
@Test func thePlatformHostAnswersTheCoresCalls() throws {
    var host = FakePlatformHost()
    host.onReadSecret = { request in
        #expect(request.secret == .sessionToken)
        return .found(.init(value: "t"))
    }
    host.onTimeZone = { TimeZoneResponse(name: "UTC") }
    host.onWriteSecret = { _ in }
    let method = "/core.v1.PlatformHostService/"
    #expect(try host.answer(method + "ReadSecret", Golden.wire("secret_request")) == Golden.wire("secret_found"))
    host.onReadSecret = { _ in .missing }
    #expect(try host.answer(method + "ReadSecret", Golden.wire("secret_request")) == Golden.wire("secret_missing"))
    #expect(try host.answer(method + "TimeZone", Data()) == Golden.wire("time_zone"))
    #expect(try host.answer(method + "WriteSecret", Golden.wire("secret_request")).isEmpty)
    #expect(throws: CoreAPIError.malformed("unknown method " + method + "Nope")) {
        try host.answer(method + "Nope", Data())
    }
    #expect(throws: CoreAPIError.unimplemented("deleteSecret")) {
        try host.answer(method + "DeleteSecret", Golden.wire("secret_request"))
    }
}

/// Only a field declared NONE prints. A secret such as the session token, raw content or a key reads [redacted] in
/// interpolation, String(reflecting:) and dump, in its own message and in one that holds it.
@Test func onlyFieldsDeclaredNonePrint() {
    let sentinel = "sentinel-6f1c"
    let session = "session-sentinel-2b8e"
    let key = "key-sentinel-91d"
    let values: [Any] = [
        WriteSecretRequest(secret: .sessionToken, value: session),
        SubmitLoginStepRequest(loginKey: key, stepKey: "s", inputs: [LoginInput(id: "code", value: sentinel)]),
        ReadSecretResponse.found(.init(value: session)),
        SendRequest(chatKey: key, text: sentinel),
        Route.conversation(.init(chatKey: key)),
    ]
    for value in values {
        var dumped = ""
        dump(value, to: &dumped)
        for printed in ["\(value)", String(reflecting: value), dumped] {
            let leaked = [sentinel, session, key].contains { printed.contains($0) }
            #expect(!leaked && printed.contains("[redacted]"), "\(printed)")
        }
    }
}

@Test func theFakeFailsUntilAClosureIsSet() async throws {
    var fake = FakeCoreAPI()
    await #expect(throws: CoreAPIError.unimplemented("start")) { try await fake.start(StartRequest()) }
    fake.onSend = { _ in .queued(.init(key: "k")) }
    #expect(try await fake.send(SendRequest()) == .queued(.init(key: "k")))
}
