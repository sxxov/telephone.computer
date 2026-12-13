import CoreClient
import Observation

/// NetworksModel lists the chat apps the person can link: one row per network, each its network's first flow, as
/// LinkFlows lists them, in the connectors' own order.
@Observable
final class NetworksModel {
    /// The rows, once LinkFlows has answered; nil before it.
    private(set) var networks: [LinkFlow]?
    /// Set when LinkFlows failed, so the screen says it could not list them.
    private(set) var failed = false
    private let core: any CoreAPI

    init(core: any CoreAPI, networks: [LinkFlow]? = nil) {
        self.core = core
        self.networks = networks
    }

    /// Reads the build's link flows and keeps each network's first.
    func load() async {
        do {
            let flows = try await core.linkFlows().flows
            var seen = Set<String>()
            networks = flows.filter { seen.insert($0.networkName).inserted }
            failed = false
        } catch {
            failed = true
        }
    }
}
