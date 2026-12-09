import CoreClient
import Observation

/// SessionModel decides the app's root from the core's session: Sign In while signed out, and what follows once signed
/// in, or when the build has no server to sign in to. Nothing else changes the root: a sign-in, a sign-out, a revoked
/// device and a deleted account all end in the core's one state.
@Observable
public final class SessionModel {
    /// What the root draws.
    public enum Root: Equatable {
        /// The core has not said yet, so the root draws the launch screen's colour and never flashes Sign In.
        case waiting
        case signIn
        /// The signed-in app, or the app of a build with no server.
        case inside
        /// The stream ended with an error: the host's keychain could not be read, as before the first unlock.
        case failed
    }

    public private(set) var root = Root.waiting
    @ObservationIgnored private let core: any CoreAPI

    public init(core: any CoreAPI) {
        self.core = core
    }

    /// Follows the core's session until the view goes. A failed stream ends with `failed`, and a new call follows it
    /// again.
    public func observe() async {
        var rows: [SessionRow] = []
        do {
            for try await update in core.observeSession() {
                update.apply(to: &rows)
                if let state = rows.first?.state {
                    root = Self.readRoot(state)
                }
            }
        } catch {
            root = .failed
        }
    }

    private static func readRoot(_ state: SessionState) -> Root {
        switch state {
        case .signedOut: .signIn
        case .signedIn, .noServer: .inside
        }
    }
}
