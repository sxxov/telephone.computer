import CoreBinding
import CoreClient
import Network
import Platform
import SwiftUI

/// The app: one window over the process's one core. App.init makes the core and its lifecycle adaptor, which sends
/// Start at once, in the app's own data directory, to the server Info.plist names. Until Start answers the window shows
/// the launch screen's colour and nothing else, so no colour steps between the two; then the root, which follows the
/// core's session. The scene's phase and the network's path reach the core only through the adaptor.
@main
struct TelephoneApp: App {
    @Environment(\.scenePhase) private var scenePhase
    @State private var lifecycle: LifecycleAdaptor
    private let build = BuildConfiguration(bundle: .main)
    private let pathMonitor = NWPathMonitor()

    init() {
        let transport = GoCoreTransport(host: DeviceHost())
        let lifecycle = LifecycleAdaptor(
            lifecycle: LifecycleServiceClient(transport: transport), core: CoreAPIClient(transport: transport),
            backgroundTime: ApplicationBackgroundTime())
        _lifecycle = State(initialValue: lifecycle)
        let build = build
        Task { await lifecycle.start(build) }
        // The monitor reports on the main queue, where the scene's phase arrives too, so the adaptor takes both in the
        // order they happened.
        pathMonitor.pathUpdateHandler = { path in
            MainActor.assumeIsolated { lifecycle.reportNetwork(Self.describeNetwork(path)) }
        }
        pathMonitor.start(queue: .main)
    }

    var body: some Scene {
        WindowGroup {
            switch lifecycle.state {
            case .starting:
                Color(uiColor: .systemBackground).ignoresSafeArea()
            case .started(let core):
                SessionRoot(core: core, build: build)
            case .failed(let reason):
                ContentUnavailableView(
                    "telephone could not open its data on this phone", systemImage: "exclamationmark.triangle",
                    description: Text(reason))
            }
        }
        .onChange(of: scenePhase, initial: true) { _, phase in
            lifecycle.recordScenePhase(phase)
        }
    }

    /// describeNetwork names the network a path uses as the adaptor's reportNetwork takes it: the interface the system
    /// prefers, so a move between Wi-Fi and cellular is a change, or nil when the path reaches nothing.
    private static func describeNetwork(_ path: NWPath) -> String? {
        guard path.status == .satisfied else { return nil }
        return path.availableInterfaces.first?.name ?? ""
    }
}
