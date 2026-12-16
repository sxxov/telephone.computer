import CoreBinding
import CoreClient
import Foundation
import Testing

// These run the real Go core, bound into Core.xcframework, on the Simulator: the seam gomobile adds.

let transport = GoCoreTransport(host: makeDeviceHost())
let core = CoreAPIClient(transport: transport)
let lifecycle = LifecycleServiceClient(transport: transport)

/// A host that names the device's time zone, as the app does: the core reads it each time a timeline opens. Its
/// keychain is empty, as a fresh install's is: Start reads and deletes a session token an earlier install left.
func makeDeviceHost() -> FakePlatformHost {
    var host = FakePlatformHost()
    host.onReadTimeZone = { ReadTimeZoneResponse(name: TimeZone.current.identifier) }
    host.onReadSecret = { _ in .missing }
    host.onDeleteSecret = { _ in }
    return host
}

@Test func startsTheCoreAndReceivesTheFirstSnapshot() async throws {
    try await lifecycle.start(StartRequest(dataDirectory: NSTemporaryDirectory(), process: .app)).value
    for try await update in core.observeTimeline(ObserveTimelineRequest(chatKey: "c", limit: 50)) {
        guard case .snapshot(let rows) = update else {
            Issue.record("the first update is not a snapshot")
            return
        }
        #expect(rows.isEmpty)
        return
    }
    Issue.record("the subscription ended before its first update")
}

@Test func aCoreErrorThrows() async {
    await #expect(throws: (any Error).self) { try await core.send(SendRequest(chatKey: "c", text: "hi")) }
}
