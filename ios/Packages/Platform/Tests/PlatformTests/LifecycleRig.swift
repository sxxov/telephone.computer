import CoreClient
import Foundation
import Platform
import Synchronization
import Testing
import UIKit

/// LifecycleRig is a LifecycleAdaptor over FakeCore and FakeBackgroundTime, with the wall clock stopped at now.
@MainActor
final class LifecycleRig {
    nonisolated static let now = Date(timeIntervalSince1970: 1_000_000)
    static let directory = URL(filePath: "/data/core", directoryHint: .isDirectory)
    static let build = BuildConfiguration(server: "https://server.test")

    let core: FakeCore
    let backgroundTime = FakeBackgroundTime()
    let adaptor: LifecycleAdaptor

    init(startFails: Bool = false) {
        core = FakeCore(startFails: startFails)
        adaptor = LifecycleAdaptor(
            lifecycle: core.service, core: FakeCoreAPI(), backgroundTime: backgroundTime, now: { LifecycleRig.now })
    }

    /// makeStarted makes a LifecycleRig whose Start has answered, with nothing else handed over.
    static func makeStarted() async throws -> LifecycleRig {
        let rig = LifecycleRig()
        rig.core.answer("start")
        await rig.start()
        try #require(rig.core.takeHandOffs() == ["start"])
        return rig
    }

    func start() async {
        await adaptor.start(LifecycleRig.build) { LifecycleRig.directory }
    }
}

/// FakeCore stands in for the core behind the transport. The fake's log holds the order of hand-off; each call's
/// closure, which runs only after its method has handed it over, then marks the call as arrived and holds its answer
/// until the test gives it.
final class FakeCore: Sendable {
    let service: FakeLifecycleService
    private let calls = HeldCalls()

    init(startFails: Bool) {
        var service = FakeLifecycleService()
        service.onStart = { [calls] request in
            calls.record { $0.starts.append(request) }
            guard !startFails else {
                // gomobile hands the app a Go error as an NSError whose description is the error's text.
                throw NSError(
                    domain: "go", code: 1, userInfo: [NSLocalizedDescriptionKey: "open core.sqlite: disk I/O error"])
            }
            await calls.hold("start")
        }
        service.onForeground = { [calls] in await calls.hold("foreground") }
        service.onBackground = { [calls] request in
            calls.record { $0.backgrounds.append(request) }
            await calls.hold("background")
        }
        service.onNetworkChanged = { [calls] request in
            calls.record { $0.networkReports.append(request.online) }
            await calls.hold("networkChanged")
        }
        self.service = service
    }

    var starts: [StartRequest] { calls.record { $0.starts } }
    var backgrounds: [BackgroundRequest] { calls.record { $0.backgrounds } }
    var networkReports: [Bool] { calls.record { $0.networkReports } }

    /// takeHandOffs is every call handed over since the last take, in order, by method.
    func takeHandOffs() -> [String] {
        let methods = service.handOffs.takeMethods()
        calls.countTaken(methods.count)
        return methods
    }

    /// answer lets the oldest unanswered call of that method answer, whether or not it has arrived yet.
    func answer(_ method: String) {
        calls.answer(method)
    }

    /// awaitHandOff waits until a call not yet taken has arrived, whichever it is: a call arrives only after its method
    /// handed it over, so takeHandOffs then has it. Waiting for any call rather than a named one lets an adaptor that
    /// hands over the wrong call fail the order the test reads next, where waiting for the right one would never end.
    func awaitHandOff() async {
        await calls.awaitArrivalBeyondTaken()
    }
}

/// HeldCalls is what FakeCore's closures share: the requests they received, the count of calls arrived and taken, and
/// a gate per call for its answer, which whichever of the call and the test comes first makes.
final class HeldCalls: Sendable {
    private let state = Mutex(State())

    private struct State {
        var requests = Requests()
        var answers: [String: CoreAnswer<Void>] = [:]
        var held: [String: Int] = [:]
        var answered: [String: Int] = [:]
        var arrived = 0
        var taken = 0
        var waiting: [(arrivals: Int, gate: CoreAnswer<Void>)] = []
    }

    struct Requests {
        var starts: [StartRequest] = []
        var backgrounds: [BackgroundRequest] = []
        var networkReports: [Bool] = []
    }

    func record<Value>(_ use: (inout Requests) -> Value) -> Value {
        state.withLock { use(&$0.requests) }
    }

    func hold(_ method: String) async {
        let (arrived, answer) = state.withLock { state in
            let key = "\(method) \(state.held[method, default: 0])"
            state.held[method, default: 0] += 1
            state.arrived += 1
            let arrived = state.waiting.filter { $0.arrivals <= state.arrived }.map(\.gate)
            state.waiting.removeAll { $0.arrivals <= state.arrived }
            return (arrived, Self.makeGate(key, in: &state.answers))
        }
        for gate in arrived {
            gate.settle(.success(()))
        }
        try? await answer.value
    }

    func countTaken(_ count: Int) {
        state.withLock { $0.taken += count }
    }

    func awaitArrivalBeyondTaken() async {
        let gate = state.withLock { state -> CoreAnswer<Void>? in
            guard state.arrived <= state.taken else { return nil }
            let gate = CoreAnswer<Void>()
            state.waiting.append((state.taken + 1, gate))
            return gate
        }
        try? await gate?.value
    }

    func answer(_ method: String) {
        let answer = state.withLock { state in
            let key = "\(method) \(state.answered[method, default: 0])"
            state.answered[method, default: 0] += 1
            return Self.makeGate(key, in: &state.answers)
        }
        answer.settle(.success(()))
    }

    private static func makeGate(_ key: String, in gates: inout [String: CoreAnswer<Void>]) -> CoreAnswer<Void> {
        if let gate = gates[key] {
            return gate
        }
        let gate = CoreAnswer<Void>()
        gates[key] = gate
        return gate
    }
}

/// FakeBackgroundTime stands in for UIApplication's background tasks: it records each task's beginning and end, and
/// expires every running task when the test says.
@MainActor
final class FakeBackgroundTime: BackgroundTime {
    var timeRemaining: TimeInterval = 25
    private var events: [String] = []
    private var expiries: [UIBackgroundTaskIdentifier: @MainActor @Sendable () -> Void] = [:]
    private var begun = 0

    func beginTask(expiring expire: @escaping @MainActor @Sendable () -> Void) -> UIBackgroundTaskIdentifier {
        begun += 1
        let task = UIBackgroundTaskIdentifier(rawValue: begun)
        events.append("begin \(task.rawValue)")
        expiries[task] = expire
        return task
    }

    func endTask(_ task: UIBackgroundTaskIdentifier) {
        events.append("end \(task.rawValue)")
        expiries[task] = nil
    }

    func expireTasks() {
        for expire in expiries.values {
            expire()
        }
    }

    func takeEvents() -> [String] {
        defer { events.removeAll() }
        return events
    }
}
