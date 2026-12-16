import CoreClient
import Foundation
import Observation
import SwiftUI
import UIKit

/// CoreState is where the process's one core is, which the app's root draws: the launch screen's colour while Start
/// runs, the navigation stack over the core once it has answered, or the failure that stopped it. The core reaches no
/// screen before Start answers, since every query fails until then and no screen retries one.
public enum CoreState {
    case starting
    case started(any CoreAPI)
    /// reason names the failure, as the core or the OS wrote it, under the one screen's fixed title.
    case failed(reason: String)
}

/// BackgroundTime is the time the OS gives the app to finish its work once it has left the screen: UIApplication's
/// background tasks, which the app gives the adaptor, since an extension has no UIApplication.
@MainActor
public protocol BackgroundTime {
    /// Begins a background task. The OS calls expire, on the main thread, if the task is still running when the app's
    /// background time runs out.
    func beginTask(expiring expire: @escaping @MainActor @Sendable () -> Void) -> UIBackgroundTaskIdentifier
    /// Ends a background task, so the OS may suspend the app once none is running.
    func endTask(_ task: UIBackgroundTaskIdentifier)
    /// The background time left, as UIApplication's backgroundTimeRemaining gives it: the largest finite value until
    /// the OS states the app's background time: on screen, and for a moment after the app leaves it.
    var timeRemaining: TimeInterval { get }
}

/// LifecycleAdaptor is the only code in the app that makes a lifecycle call: it turns the process's events into the
/// core's calls, in the order the events happened (RFC §5.6). Process start is Start; the scene's return to active,
/// after launch or from the background, is Foreground; its move to the background is Background, inside a background
/// task; the network's reports are NetworkChanged. The core orders the calls by when the transport receives them, so
/// the order of hand-off is what this keeps.
///
/// Every method runs on the main actor, where the OS delivers the events, and the lifecycle client's methods hand
/// their call over before they return, so a check made here and the core's receipt of the call it allows happen with
/// no suspension between them. Only the wait for an answer suspends. Once started, the core answers every one of
/// these calls without an error, so a failure means a core and an app built from different schemas, and it ends the
/// process.
@MainActor
@Observable
public final class LifecycleAdaptor {
    public private(set) var state = CoreState.starting

    @ObservationIgnored private let lifecycle: any LifecycleService
    @ObservationIgnored private let core: any CoreAPI
    @ObservationIgnored private let backgroundTime: any BackgroundTime
    @ObservationIgnored private let now: () -> Date

    // The calls that wait for the previous call's answer, oldest first. Foreground never joins it.
    @ObservationIgnored private var waiting: [WaitingCall] = []

    // Set once Start has answered; until then every call waits, since the core fails each one before it.
    @ObservationIgnored private var started = false

    // Set while the scene is away: at launch, and from each move to the background until the next return to active.
    // A return to active from inactive alone (a call banner, Control Centre, the app switcher's peek) sends nothing,
    // since the connections never left.
    @ObservationIgnored private var away = true

    // Set when the scene became active before Start answered, so Foreground is the first call after it.
    @ObservationIgnored private var foregroundDue = false

    // Set while a call from the waiting line has been handed over and has not answered.
    @ObservationIgnored private var answering = false

    // How many calls sent at once have been handed over and have not answered. The core lets calls race for its turn,
    // and a Foreground ends only the calls sent before it, so a call sent after one must wait for its answer.
    @ObservationIgnored private var unansweredAtOnce = 0

    @ObservationIgnored private var networkReported = false
    @ObservationIgnored private var reportedNetwork: String?

    /// now is the wall clock a Background's deadline counts from.
    public init(
        lifecycle: any LifecycleService, core: any CoreAPI, backgroundTime: any BackgroundTime,
        now: @escaping () -> Date = Date.init
    ) {
        self.lifecycle = lifecycle
        self.core = core
        self.backgroundTime = backgroundTime
        self.now = now
    }

    /// start prepares the data directory and starts the core there, the process's first lifecycle call, talking to the
    /// build's server and holding what the build gave it for signing in (BuildConfiguration) and the phone's own
    /// description. Then it sends what the process's events asked for while Start ran. A failure is final, with no
    /// retry: the data directory is unusable or the core could not start, and only a fix outside the app helps; nothing
    /// is sent after it.
    public func start(
        _ build: BuildConfiguration, device: DeviceDescription = .describeThisPhone(),
        prepareDirectory: () throws -> URL = { try DataDirectory.prepare() }
    ) async {
        do {
            let directory = try prepareDirectory()
            try await lifecycle.start(
                StartRequest(
                    dataDirectory: directory.path, serverUrl: build.server, device: device, identity: build.identity,
                    devSignInKey: build.devSignInKey, process: .app)
            ).value
        } catch {
            state = .failed(reason: error.localizedDescription)
            dropWaitingCalls()
            return
        }
        state = .started(core)
        started = true
        if foregroundDue {
            foregroundDue = false
            handOverAtOnce { $0.foreground() }
        }
        handOverNext()
    }

    /// recordScenePhase takes the scene's move to phase. Active after launch or after the background is Foreground;
    /// the background is Background; inactive sends nothing.
    public func recordScenePhase(_ phase: ScenePhase) {
        if case .failed = state { return }
        switch phase {
        case .active where away:
            away = false
            sendForeground()
        case .background where !away:
            away = true
            queueBackground()
        default:
            break
        }
    }

    /// reportNetwork takes the network in use, named so that another network has another name, or nil when there is
    /// none. The core resets every connection on each online report, and NWPathMonitor reports the path in use as soon
    /// as the app listens, so only a change goes, and the first report only if it says offline.
    public func reportNetwork(_ network: String?) {
        if case .failed = state { return }
        let first = !networkReported
        if !first && network == reportedNetwork { return }
        networkReported = true
        reportedNetwork = network
        if first && network != nil { return }
        waiting.append(.networkChanged(online: network != nil))
        handOverNext()
    }

    // expireBackgroundTask is the expiration handler of a Background's background task: the OS is about to suspend the
    // app, so the task ends now, whether or not the Background has answered.
    private func expireBackgroundTask(of call: BackgroundCall) {
        endBackgroundTask(of: call)
    }

    // sendForeground drops every Background not yet handed over, since one handed over after this Foreground would
    // disconnect a visible app, then sends Foreground past whatever call is waiting for its answer.
    private func sendForeground() {
        waiting.removeAll { call in
            guard case .background(let background) = call else { return false }
            endBackgroundTask(of: background)
            return true
        }
        guard started else {
            foregroundDue = true
            return
        }
        handOverAtOnce { $0.foreground() }
    }

    // queueBackground begins the Background's background task, so the OS lets the app run until it answers, and queues
    // it behind the calls before it.
    private func queueBackground() {
        let call = BackgroundCall()
        call.task = backgroundTime.beginTask { [weak self] in
            self?.expireBackgroundTask(of: call)
        }
        waiting.append(.background(call))
        handOverNext()
    }

    // handOverAtOnce hands a call to the transport now, waiting for no other call's answer, and holds the waiting line
    // until it answers. It is the one path for a call that ends what runs, so it takes the call instead of naming
    // Foreground.
    private func handOverAtOnce(_ call: (any LifecycleService) -> CoreAnswer<Void>) {
        unansweredAtOnce += 1
        let answer = call(lifecycle)
        Task {
            await requireAnswer(answer)
            unansweredAtOnce -= 1
            handOverNext()
        }
    }

    // handOverNext hands the oldest waiting call to the transport once Start has answered and no handed-over call is
    // waiting for its answer. Taking the call off the line and handing it over happen in one stretch, so a Foreground
    // cannot arrive between the two.
    private func handOverNext() {
        guard started, !answering, unansweredAtOnce == 0, !waiting.isEmpty else { return }
        let next = waiting.removeFirst()
        answering = true
        let answer =
            switch next {
            case .background:
                lifecycle.background(BackgroundRequest(deadline: readBackgroundDeadline()))
            case .networkChanged(let online):
                lifecycle.networkChanged(NetworkChangedRequest(online: online))
            }
        Task {
            await requireAnswer(answer)
            if case .background(let call) = next {
                endBackgroundTask(of: call)
            }
            answering = false
            handOverNext()
        }
    }

    // readBackgroundDeadline returns the deadline the OS states for a Background: now plus the background time left,
    // while that is finite. Until the OS has stated the background time, on screen and as the app leaves, UIKit gives
    // the largest finite value, which states none.
    private func readBackgroundDeadline() -> Date? {
        let remaining = backgroundTime.timeRemaining
        guard remaining < .greatestFiniteMagnitude else { return nil }
        return now().addingTimeInterval(remaining)
    }

    private func endBackgroundTask(of call: BackgroundCall) {
        guard let task = call.task else { return }
        call.task = nil
        backgroundTime.endTask(task)
    }

    // dropWaitingCalls forgets every waiting call, ending the background task of each Background among them.
    private func dropWaitingCalls() {
        for case .background(let call) in waiting {
            endBackgroundTask(of: call)
        }
        waiting.removeAll()
    }

    private func requireAnswer(_ answer: CoreAnswer<Void>) async {
        do {
            try await answer.value
        } catch {
            preconditionFailure("a lifecycle call failed after Start: the core and the app differ in schema")
        }
    }
}

/// BackgroundCall is one Background, from its move to the background until its answer, and the background task the OS
/// runs it in.
@MainActor
private final class BackgroundCall {
    var task: UIBackgroundTaskIdentifier?
}

// WaitingCall is a lifecycle call that waits for the previous call's answer before it goes.
private enum WaitingCall {
    case background(BackgroundCall)
    case networkChanged(online: Bool)
}
