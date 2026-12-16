import CoreClient
import Foundation
import Platform
import Testing

/// LifecycleAdaptor over the generated lifecycle fake: what reaches the core, in what order, and what the root draws.
/// The fake records each call as its method is called, which is when GoCoreTransport hands it to the core; FakeCore
/// holds each answer until the test gives it. A test waits for the next call to arrive, whichever it is, and requires
/// the order handed over before it waits again, so an adaptor that sends the wrong call fails rather than hangs.
@MainActor
struct LifecycleAdaptorTests {
    @Test func callsReachTheCoreInEventOrderEachAfterThePreviousAnswerExceptForeground() async throws {
        let rig = try await LifecycleRig.makeStarted()
        rig.adaptor.recordScenePhase(.active)
        rig.adaptor.reportNetwork("en0")
        rig.adaptor.recordScenePhase(.background)
        try #require(rig.core.takeHandOffs() == ["foreground"])

        rig.core.answer("foreground")
        await rig.core.awaitHandOff()
        try #require(rig.core.takeHandOffs() == ["background"])
        rig.adaptor.reportNetwork(nil)
        rig.adaptor.reportNetwork("pdp_ip0")
        try #require(rig.core.takeHandOffs().isEmpty)
        rig.core.answer("background")
        await rig.core.awaitHandOff()
        try #require(rig.core.takeHandOffs() == ["networkChanged"])
        rig.core.answer("networkChanged")
        await rig.core.awaitHandOff()
        #expect(rig.core.takeHandOffs() == ["networkChanged"])
        #expect(rig.core.networkReports == [false, true])
    }

    /// The core lets calls race for its turn and ends only those sent before a Foreground, so a Background handed over
    /// while a Foreground runs could take the turn first and leave the core connected with the app off screen.
    @Test func aCallQueuedAfterAForegroundWaitsForItsAnswer() async throws {
        let rig = try await LifecycleRig.makeStarted()
        rig.adaptor.recordScenePhase(.active)
        rig.adaptor.recordScenePhase(.background)
        rig.adaptor.reportNetwork(nil)
        try #require(rig.core.takeHandOffs() == ["foreground"])

        rig.core.answer("foreground")
        await rig.core.awaitHandOff()
        #expect(rig.core.takeHandOffs() == ["background"])
    }

    /// Foreground goes at once, past the call in flight, and drops the Background queued behind that call. The call's
    /// answer and the Foreground event come back to back, so the Background is still queued when the Foreground comes.
    /// Each call is handed over by the time the event that sent it returns, so nothing can come between the adaptor's
    /// decision and the core's receipt of the call.
    @Test func foregroundGoesAtOnceAndDropsABackgroundNotYetHandedOver() async throws {
        let rig = try await LifecycleRig.makeStarted()
        rig.adaptor.reportNetwork(nil)
        try #require(rig.core.takeHandOffs() == ["networkChanged"])
        rig.adaptor.recordScenePhase(.active)
        try #require(rig.core.takeHandOffs() == ["foreground"])
        rig.core.answer("foreground")
        rig.adaptor.recordScenePhase(.background)

        rig.core.answer("networkChanged")
        rig.adaptor.recordScenePhase(.active)
        try #require(rig.core.takeHandOffs() == ["foreground"])
        rig.core.answer("foreground")
        rig.adaptor.reportNetwork("en0")
        await rig.core.awaitHandOff()
        #expect(rig.core.takeHandOffs() == ["networkChanged"])
        #expect(rig.backgroundTime.takeEvents() == ["begin 1", "end 1"])
    }

    @Test func everythingWaitsForStartsAnswer() async throws {
        let rig = LifecycleRig()
        let start = Task { await rig.start() }
        await rig.core.awaitHandOff()
        rig.adaptor.recordScenePhase(.active)
        rig.adaptor.recordScenePhase(.background)
        rig.adaptor.reportNetwork(nil)
        try #require(rig.core.takeHandOffs() == ["start"])

        rig.core.answer("start")
        await start.value
        try #require(rig.core.takeHandOffs() == ["foreground"])
        rig.core.answer("foreground")
        await rig.core.awaitHandOff()
        try #require(rig.core.takeHandOffs() == ["background"])
        rig.core.answer("background")
        await rig.core.awaitHandOff()
        #expect(rig.core.takeHandOffs() == ["networkChanged"])
    }

    @Test func aForegroundBeforeStartAnswersDropsTheBackgroundBeforeIt() async throws {
        let rig = LifecycleRig()
        let start = Task { await rig.start() }
        await rig.core.awaitHandOff()
        rig.adaptor.recordScenePhase(.active)
        rig.adaptor.recordScenePhase(.background)
        rig.adaptor.recordScenePhase(.active)
        try #require(rig.core.takeHandOffs() == ["start"])
        rig.core.answer("start")
        await start.value
        try #require(rig.core.takeHandOffs() == ["foreground"])

        rig.core.answer("foreground")
        rig.adaptor.reportNetwork(nil)
        await rig.core.awaitHandOff()
        #expect(rig.core.takeHandOffs() == ["networkChanged"])
        #expect(rig.backgroundTime.takeEvents() == ["begin 1", "end 1"])
    }

    @Test func nothingFollowsAFailedStart() async {
        let rig = LifecycleRig(startFails: true)
        rig.adaptor.recordScenePhase(.active)
        rig.adaptor.recordScenePhase(.background)
        await rig.start()
        rig.adaptor.recordScenePhase(.active)
        rig.adaptor.recordScenePhase(.background)
        rig.adaptor.reportNetwork(nil)

        #expect(rig.core.takeHandOffs() == ["start"])
        #expect(rig.backgroundTime.takeEvents() == ["begin 1", "end 1"])
        guard case .failed(let reason) = rig.adaptor.state else {
            Issue.record("state is \(rig.adaptor.state), want failed")
            return
        }
        #expect(reason == "open core.sqlite: disk I/O error")
    }

    @Test func aDataDirectoryThatCannotBePreparedFailsBeforeStart() async {
        let rig = LifecycleRig()
        await rig.adaptor.start(LifecycleRig.build) { throw CocoaError(.fileWriteNoPermission) }

        #expect(rig.core.takeHandOffs().isEmpty)
        guard case .failed = rig.adaptor.state else {
            Issue.record("state is \(rig.adaptor.state), want failed")
            return
        }
    }

    @Test func startHandsTheCoreItsProcessAndWhatTheBuildAndThePhoneGive() async {
        let rig = LifecycleRig()
        let build = BuildConfiguration(
            server: "https://server.test", devSignInKey: "dev-key", googleIosClientId: "1-a.apps.googleusercontent.com",
            googleRedirectScheme: "com.googleusercontent.apps.1-a")
        let phone = DeviceDescription(platform: .ios, model: "iPhone18,1")
        rig.core.answer("start")
        await rig.adaptor.start(build, device: phone) { LifecycleRig.directory }

        let request = rig.core.starts.first
        #expect(request?.dataDirectory == "/data/core")
        #expect(request?.serverUrl == "https://server.test")
        #expect(request?.process == .app)
        #expect(request?.device == phone)
        #expect(request?.devSignInKey == "dev-key")
        #expect(request?.identity?.googleIosClientId == "1-a.apps.googleusercontent.com")
        #expect(request?.identity?.googleRedirectScheme == "com.googleusercontent.apps.1-a")
        guard case .started = rig.adaptor.state else {
            Issue.record("state is \(rig.adaptor.state), want started")
            return
        }
    }

    @Test func aBuildWithNoGoogleClientHandsTheCoreNoIdentity() async throws {
        let rig = try await LifecycleRig.makeStarted()
        #expect(rig.core.starts.count == 1)
        #expect(rig.core.starts.first?.identity == nil)
    }

    /// The background time left, and the deadline it states: none while UIKit gives the largest finite value, as it
    /// does until the OS states the time, on screen and as the app leaves, or infinity.
    nonisolated private static let deadlines: [(TimeInterval, Date?)] = [
        (25, LifecycleRig.now.addingTimeInterval(25)), (.greatestFiniteMagnitude, nil), (.infinity, nil),
    ]

    @Test(arguments: deadlines) func backgroundsDeadlineIsNowPlusTheTimeRemainingWhileThatIsFinite(
        remaining: TimeInterval, deadline: Date?
    ) async throws {
        let rig = try await LifecycleRig.makeStarted()
        rig.backgroundTime.timeRemaining = remaining
        rig.adaptor.recordScenePhase(.active)
        try #require(rig.core.takeHandOffs() == ["foreground"])
        rig.core.answer("foreground")
        rig.adaptor.recordScenePhase(.background)
        await rig.core.awaitHandOff()
        try #require(rig.core.takeHandOffs() == ["background"])
        #expect(rig.core.backgrounds.map(\.deadline) == [deadline])
    }

    @Test func theBackgroundTaskBeginsBeforeTheBackgroundAndEndsAfterItsAnswer() async throws {
        let rig = try await LifecycleRig.makeStarted()
        rig.adaptor.recordScenePhase(.active)
        rig.adaptor.reportNetwork(nil)
        rig.adaptor.recordScenePhase(.background)
        #expect(rig.backgroundTime.takeEvents() == ["begin 1"])
        try #require(rig.core.takeHandOffs() == ["foreground"])
        rig.core.answer("foreground")
        await rig.core.awaitHandOff()
        try #require(rig.core.takeHandOffs() == ["networkChanged"])
        rig.core.answer("networkChanged")
        await rig.core.awaitHandOff()
        try #require(rig.core.takeHandOffs() == ["background"])
        #expect(rig.backgroundTime.takeEvents().isEmpty)

        rig.core.answer("background")
        rig.adaptor.reportNetwork("en0")
        await rig.core.awaitHandOff()
        #expect(rig.core.takeHandOffs() == ["networkChanged"])
        #expect(rig.backgroundTime.takeEvents() == ["end 1"])
    }

    @Test func theExpirationHandlerEndsTheBackgroundTaskOnce() async throws {
        let rig = try await LifecycleRig.makeStarted()
        rig.adaptor.recordScenePhase(.active)
        try #require(rig.core.takeHandOffs() == ["foreground"])
        rig.core.answer("foreground")
        rig.adaptor.recordScenePhase(.background)
        await rig.core.awaitHandOff()
        try #require(rig.core.takeHandOffs() == ["background"])
        rig.backgroundTime.expireTasks()
        #expect(rig.backgroundTime.takeEvents() == ["begin 1", "end 1"])

        rig.core.answer("background")
        rig.adaptor.reportNetwork(nil)
        await rig.core.awaitHandOff()
        #expect(rig.core.takeHandOffs() == ["networkChanged"])
        #expect(rig.backgroundTime.takeEvents().isEmpty)
    }

    @Test func networkChangedGoesOnlyOnAChangeAndTheFirstReportOnlyIfOffline() async throws {
        let online = try await LifecycleRig.makeStarted()
        online.adaptor.reportNetwork("en0")
        online.adaptor.reportNetwork("en0")
        try #require(online.core.takeHandOffs().isEmpty)
        online.adaptor.reportNetwork("pdp_ip0")
        await online.core.awaitHandOff()
        try #require(online.core.takeHandOffs() == ["networkChanged"])
        online.core.answer("networkChanged")
        online.adaptor.reportNetwork(nil)
        await online.core.awaitHandOff()
        try #require(online.core.takeHandOffs() == ["networkChanged"])
        online.core.answer("networkChanged")
        online.adaptor.reportNetwork(nil)
        online.adaptor.reportNetwork("pdp_ip0")
        await online.core.awaitHandOff()
        #expect(online.core.takeHandOffs() == ["networkChanged"])
        #expect(online.core.networkReports == [true, false, true])

        let offline = try await LifecycleRig.makeStarted()
        offline.adaptor.reportNetwork(nil)
        await offline.core.awaitHandOff()
        #expect(offline.core.takeHandOffs() == ["networkChanged"])
        #expect(offline.core.networkReports == [false])
    }

    /// A call banner, Control Centre or the app switcher's peek moves the scene to inactive and back, and the
    /// connections never left, so only a return from the background, or the first active after launch, is Foreground.
    @Test func onlyTheFirstActiveOrAReturnFromTheBackgroundSendsForeground() async throws {
        let rig = try await LifecycleRig.makeStarted()
        rig.adaptor.recordScenePhase(.inactive)
        rig.adaptor.recordScenePhase(.active)
        rig.adaptor.recordScenePhase(.inactive)
        rig.adaptor.recordScenePhase(.active)
        try #require(rig.core.takeHandOffs() == ["foreground"])
        rig.core.answer("foreground")
        rig.adaptor.recordScenePhase(.inactive)
        rig.adaptor.recordScenePhase(.background)
        await rig.core.awaitHandOff()
        rig.adaptor.recordScenePhase(.inactive)
        rig.adaptor.recordScenePhase(.active)
        #expect(rig.core.takeHandOffs() == ["background", "foreground"])
    }
}
