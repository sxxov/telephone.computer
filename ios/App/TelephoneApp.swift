import CoreBinding
import CoreClient
import Platform
import SwiftUI

/// The app: one window over the process's one core. App.init makes the core and sends Start at once, in the app's own
/// data directory, to the server Info.plist names. Until Start answers the window shows the launch screen's colour and
/// nothing else, so no colour steps between the two; then the root, which follows the core's session.
@main
struct TelephoneApp: App {
    @Environment(\.scenePhase) private var scenePhase
    @State private var coreStart: CoreStart
    private let build = BuildConfiguration(bundle: .main)

    init() {
        let transport = GoCoreTransport(host: DeviceHost())
        let coreStart = CoreStart(
            lifecycle: LifecycleServiceClient(transport: transport), core: CoreAPIClient(transport: transport))
        _coreStart = State(initialValue: coreStart)
        let build = build
        Task { await coreStart.start(build) }
    }

    var body: some Scene {
        WindowGroup {
            switch coreStart.state {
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
            if phase == .active {
                Task { await coreStart.recordActive() }
            }
        }
    }
}
