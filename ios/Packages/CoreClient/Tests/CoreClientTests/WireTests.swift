import Foundation
import Testing

@testable import CoreClient

struct Transport: CoreTransport {
    func submit(_ method: String, _ request: Data) -> CoreAnswer<Data> {
        CoreAnswer(
            Result {
                var reader = ProtoReader(request)
                let send = try SendRequest(proto: &reader)
                let sendMethod = try #require(String(bytes: Golden.readWire("method_send"), encoding: .utf8))
                #expect(method == sendMethod && send.text == "hi")
                return try Golden.readWire("refused")
            })
    }

    func subscribe(_ method: String, _ request: Data) -> AsyncThrowingStream<Data, any Error> {
        AsyncThrowingStream {
            $0.yield(with: Result { try Golden.readWire("changes") })
            $0.finish()
        }
    }
}

struct FailingTransport: CoreTransport {
    func submit(_ method: String, _ request: Data) -> CoreAnswer<Data> {
        CoreAnswer(.failure(CoreAPIError.unimplemented(method)))
    }

    func subscribe(_ method: String, _ request: Data) -> AsyncThrowingStream<Data, any Error> {
        AsyncThrowingStream {
            $0.yield(with: Result { try Golden.readWire("changes") })
            $0.finish(throwing: CoreAPIError.malformed("core.v1.ObserveTimelineResponse"))
        }
    }
}

struct WireTests {
    @Test func sendDecodesTheCoresAnswer() async throws {
        let client = CoreAPIClient(transport: Transport())
        #expect(try await client.send(SendRequest(chatKey: "c", text: "hi")) == .refused(.init(reason: .tooLong)))
        #expect(try SendResponse.refused(.init(reason: .tooLong)).encoded() == Golden.readWire("refused"))
    }

    /// The golden's update inserts "a" after "b", then removes "b": only applied in order does it leave just "a".
    @Test func observedChangesApplyInOrder() async throws {
        let row = TimelineRow(
            key: "b", sentAt: Date(), status: .read, quote: .empty, memory: .noMemoryMark, run: .alone,
            summary: MessageSummary(mediaKind: .noMediaKind, kind: .message), kind: .message)
        var rows = [row]
        for try await update in CoreAPIClient(transport: Transport()).observeTimeline(.init(chatKey: "c")) {
            update.apply(to: &rows)
        }
        #expect(rows.map(\.key) == ["a"])
        #expect(rows[0].senderName == "A" && rows[0].fromMe && rows[0].status == .sent)
        #expect(rows[0].sentAt == Date(timeIntervalSince1970: 1234 + 5e-9))
    }

    /// The core's stream fails just after an update, before the client takes it: the client still gives the update,
    /// and then the failure.
    @Test func anUpdateJustBeforeAFailureArrivesAheadOfIt() async {
        var updates = 0
        await #expect(throws: CoreAPIError.malformed("core.v1.ObserveTimelineResponse")) {
            for try await _ in CoreAPIClient(transport: FailingTransport()).observeTimeline(.init(chatKey: "c")) {
                updates += 1
            }
        }
        #expect(updates == 1)
    }

    /// Each of the core's diffs in the golden, applied to the rows before, gives the rows after: the core's Diff is
    /// held to this apply, the one the screens use.
    @Test func eachDiffOfTheCoreTurnsTheRowsBeforeIntoTheRowsAfter() throws {
        func decode(_ hex: String) throws -> ObserveTimelineResponse {
            var reader = ProtoReader(Golden.decodeHex(hex))
            return try ObserveTimelineResponse(proto: &reader)
        }
        let cases = try Golden.readLines("diff.txt")
        #expect(!cases.isEmpty)
        for fields in cases {
            var rows = try decode(fields[1]).rows
            try Observed(decode(fields[2])).apply(to: &rows)
            #expect(try rows == decode(fields[3]).rows, "\(fields[0])")
        }
    }

    /// The golden's stream is two messages after their lengths, as Go's protodelim writes them: the changes update,
    /// then the time zone answer. A stream cut short of its last length fails.
    @Test func aDelimitedStreamSplitsIntoItsMessages() throws {
        let stream = try Golden.readWire("delimited")
        #expect(try delimited(stream) == [Golden.readWire("changes"), Golden.readWire("time_zone")])
        #expect(throws: CoreAPIError.malformed("length")) { try delimited(stream.dropLast()) }
    }

    @Test func aChangeOutsideTheRowsFailsDecoding() {
        let response = ObserveTimelineResponse(changes: [.update(.init(row: 0))])
        #expect(throws: CoreAPIError.malformed("core.v1.RowChange row")) { try Observed(response) }
    }

    @Test func aMissingEnumOrCaseFailsDecoding() throws {
        var missingReason = try ProtoReader(Golden.readWire("refused_no_reason"))
        #expect(throws: CoreAPIError.malformed("missing core.v1.SendResponse.Refused.reason")) {
            try SendResponse(proto: &missingReason)
        }
        var unknownReason = try ProtoReader(Golden.readWire("refused_unknown_reason"))
        #expect(throws: CoreAPIError.self) { try SendResponse(proto: &unknownReason) }
        var empty = ProtoReader(Data())
        #expect(throws: CoreAPIError.self) { try SendResponse(proto: &empty) }
    }

    @Test func everyImportStateDecodesWithItsReason() throws {
        let bytes = try Golden.readWire("setup_imports")
        var reader = ProtoReader(bytes)
        let response = try ObserveSetupResponse(proto: &reader)
        #expect(response.snapshot)
        let row = try #require(response.rows.first)
        #expect(row.screen == .importing)
        #expect(row.imports.map(\.phase) == [.waiting, .receiving, .receiving, .imported])
        #expect(row.imports.map(\.chats) == [0, 4, 4, 7])
        #expect(row.imports.map(\.messages) == [0, 9, 9, 14])
        #expect(row.imports.map(\.stuck) == [false, false, true, false])
        #expect(
            row.imports.map(\.reason) == [.noSetupStuckReason, .noSetupStuckReason, .phoneQuiet, .noSetupStuckReason])
        #expect(response.encoded() == bytes)
    }

    /// An optional message the core leaves out decodes as nil and writes nothing.
    @Test func aChatWithNoActivityDecodesWithNoTime() throws {
        var reader = try ProtoReader(Golden.readWire("inbox_row_no_activity"))
        let row = try InboxRow(proto: &reader)
        #expect(row.lastActivityAt == nil)
        #expect(row.key == "a")
        #expect(try row.encoded() == Golden.readWire("inbox_row_no_activity"))
    }

    /// The app answers the core's calls through the generated dispatcher: it decodes the core's request, calls the host
    /// and encodes its answer as the Go client decodes it. A method it does not know fails, as does an unset closure.
    @Test func thePlatformHostAnswersTheCoresCalls() throws {
        var host = FakePlatformHost()
        host.onReadSecret = { request in
            #expect(request.secret == .sessionToken)
            return .found(.init(value: "t"))
        }
        host.onReadTimeZone = { ReadTimeZoneResponse(name: "UTC") }
        host.onReadBackgroundDeadline = { ReadBackgroundDeadlineResponse(deadline: Date(timeIntervalSince1970: 1234)) }
        host.onWriteSecret = { _ in }
        let read = try #require(String(bytes: Golden.readWire("method_read_secret"), encoding: .utf8))
        let write = try #require(String(bytes: Golden.readWire("method_write_secret"), encoding: .utf8))
        let delete = try #require(String(bytes: Golden.readWire("method_delete_secret"), encoding: .utf8))
        let timeZone = try #require(String(bytes: Golden.readWire("method_read_time_zone"), encoding: .utf8))
        let backgroundDeadline = try #require(
            String(bytes: Golden.readWire("method_read_background_deadline"), encoding: .utf8))
        let unknown = read + "Nope"
        #expect(
            try host.answer(read, Golden.readWire("secret_request")) == Golden.readWire("secret_found")
        )
        host.onReadSecret = { _ in .missing }
        #expect(
            try host.answer(read, Golden.readWire("secret_request"))
                == Golden.readWire("secret_missing"))
        #expect(try host.answer(timeZone, Data()) == Golden.readWire("time_zone"))
        #expect(try host.answer(backgroundDeadline, Data()) == Golden.readWire("background_deadline"))
        host.onReadBackgroundDeadline = { ReadBackgroundDeadlineResponse() }
        #expect(try host.answer(backgroundDeadline, Data()).isEmpty)
        #expect(try host.answer(write, Golden.readWire("secret_request")).isEmpty)
        #expect(throws: CoreAPIError.malformed("unknown method " + unknown)) {
            try host.answer(unknown, Data())
        }
        #expect(throws: CoreAPIError.unimplemented("deleteSecret")) {
            try host.answer(delete, Golden.readWire("secret_request"))
        }
    }

}
