import CoreClient
import Foundation
import Platform
import Testing

/// CoreStart over the generated lifecycle fake: what reaches the core, in what order, and what the root draws.
@MainActor
struct CoreStartTests {
    private let directory = URL(filePath: "/data/core", directoryHint: .isDirectory)

    @Test func aSceneActiveBeforeStartAnswersSendsForegroundOnceStartHasAnswered() async {
        let calls = CallLog()
        let start = CoreStart(lifecycle: calls.makeLifecycle(), core: FakeCoreAPI())

        await start.recordActive()
        #expect(await calls.names.isEmpty)
        await start.start(BuildConfiguration(server: "https://server.test")) { directory }
        await start.recordActive()

        #expect(await calls.names == ["start /data/core https://server.test", "foreground"])
        guard case .started = start.state else {
            Issue.record("state is \(start.state), want started")
            return
        }
    }

    @Test func startHandsTheCoreItsProcessAndWhatTheBuildAndThePhoneGive() async {
        let calls = CallLog()
        let start = CoreStart(lifecycle: calls.makeLifecycle(), core: FakeCoreAPI())
        let build = BuildConfiguration(
            server: "https://server.test", devSignInKey: "dev-key", googleIosClientId: "1-a.apps.googleusercontent.com",
            googleRedirectScheme: "com.googleusercontent.apps.1-a")
        let phone = DeviceDescription(platform: .ios, model: "iPhone18,1")

        await start.start(build, device: phone) { directory }

        let request = await calls.lastStart
        #expect(request?.process == .app)
        #expect(request?.device == phone)
        #expect(request?.devSignInKey == "dev-key")
        #expect(request?.identity?.googleIosClientId == "1-a.apps.googleusercontent.com")
        #expect(request?.identity?.googleRedirectScheme == "com.googleusercontent.apps.1-a")
    }

    @Test func aBuildWithNoGoogleClientHandsTheCoreNoIdentity() async {
        let calls = CallLog()
        let start = CoreStart(lifecycle: calls.makeLifecycle(), core: FakeCoreAPI())

        await start.start(BuildConfiguration(server: "https://server.test")) { directory }

        #expect(await calls.lastStart?.identity == nil)
    }

    @Test func onlyTheFirstSceneActiveAfterStartSendsForeground() async {
        let calls = CallLog()
        let start = CoreStart(lifecycle: calls.makeLifecycle(), core: FakeCoreAPI())

        await start.start(BuildConfiguration(server: "https://server.test")) { directory }
        await start.recordActive()
        await start.recordActive()

        #expect(await calls.names == ["start /data/core https://server.test", "foreground"])
    }

    @Test func aFailedStartIsShownAndSendsNothingMore() async {
        let calls = CallLog(startFails: true)
        let start = CoreStart(lifecycle: calls.makeLifecycle(), core: FakeCoreAPI())

        await start.start(BuildConfiguration(server: "https://server.test")) { directory }
        await start.recordActive()

        #expect(await calls.names == ["start /data/core https://server.test"])
        guard case .failed(let reason) = start.state else {
            Issue.record("state is \(start.state), want failed")
            return
        }
        #expect(reason == "open core.sqlite: disk I/O error")
    }

    @Test func aDataDirectoryThatCannotBePreparedFailsBeforeStart() async {
        let calls = CallLog()
        let start = CoreStart(lifecycle: calls.makeLifecycle(), core: FakeCoreAPI())

        await start.start(BuildConfiguration(server: "https://server.test")) {
            throw CocoaError(.fileWriteNoPermission)
        }

        #expect(await calls.names.isEmpty)
        guard case .failed = start.state else {
            Issue.record("state is \(start.state), want failed")
            return
        }
    }
}

/// CallLog records each lifecycle call the fake it makes receives.
private actor CallLog {
    private(set) var names: [String] = []
    private(set) var lastStart: StartRequest?
    private let startFails: Bool

    init(startFails: Bool = false) {
        self.startFails = startFails
    }

    nonisolated func makeLifecycle() -> FakeLifecycleService {
        var lifecycle = FakeLifecycleService()
        lifecycle.onStart = { request in
            try await self.recordStart(request)
        }
        lifecycle.onForeground = {
            await self.record("foreground")
        }
        return lifecycle
    }

    private func recordStart(_ request: StartRequest) throws {
        names.append("start \(request.dataDirectory) \(request.serverUrl)")
        lastStart = request
        if startFails {
            // gomobile hands the app a Go error as an NSError whose description is the error's text.
            throw NSError(
                domain: "go", code: 1, userInfo: [NSLocalizedDescriptionKey: "open core.sqlite: disk I/O error"])
        }
    }

    private func record(_ name: String) {
        names.append(name)
    }
}
