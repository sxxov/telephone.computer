import CoreClient
import Foundation
import Observation

/// CoreState is where the process's one core is, which the app's root draws: the launch screen's colour while Start
/// runs, the navigation stack over the core once it has answered, or the failure that stopped it. The core reaches no
/// screen before Start answers, since every query fails until then and no screen retries one.
public enum CoreState {
    case starting
    case started(any CoreAPI)
    /// reason names the failure, as the core or the OS wrote it, under the one screen's fixed title.
    case failed(reason: String)
}

/// CoreStart starts the process's one core over lifecycle and reports where it is in state.
@MainActor
@Observable
public final class CoreStart {
    public private(set) var state = CoreState.starting

    @ObservationIgnored private let lifecycle: any LifecycleService
    @ObservationIgnored private let core: any CoreAPI
    @ObservationIgnored private var hasBeenActive = false

    public init(lifecycle: any LifecycleService, core: any CoreAPI) {
        self.lifecycle = lifecycle
        self.core = core
    }

    /// start prepares the data directory and starts the core there, talking to the build's server and holding what the
    /// build gave it for signing in (BuildConfiguration) and the phone's own description. A failure is final, with no
    /// retry: the data directory is unusable or the core could not start, and only a fix outside the app helps. Once
    /// Start has answered, it sends Foreground if a scene has already been active.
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
            return
        }
        state = .started(core)
        if hasBeenActive {
            await sendForeground()
        }
    }

    /// recordActive takes a scene's turn to active. The process's first sends Foreground, at once if Start has
    /// answered and when it answers otherwise; the lifecycle adaptor will send every later one.
    public func recordActive() async {
        guard !hasBeenActive else { return }
        hasBeenActive = true
        if case .started = state {
            await sendForeground()
        }
    }

    private func sendForeground() async {
        // A Foreground that fails leaves the accounts unconnected, which their own status shows; the root has nothing
        // to draw for it.
        _ = try? await lifecycle.foreground().value
    }
}
