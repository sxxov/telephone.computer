import CoreClient
import Observation

/// SignInModel runs one sign-in at a time for the screen: it asks the core to begin, hands the platform's answer back
/// to the core to finish, and holds what the screen shows meanwhile. It knows no nonce, token or server: the core does.
/// A success changes the session, which the root follows by leaving the screen, so it sets nothing of its own.
@Observable
final class SignInModel {
    /// What the screen shows under the buttons, in the place of the terms line.
    enum State: Equatable {
        case idle
        case signingIn
        /// The provider or our server refused the attempt.
        case refused
        /// Nothing answered: the person can only tap again.
        case unreachable
    }

    private(set) var state: State
    let offersGoogle: Bool
    let offersDev: Bool
    @ObservationIgnored private let core: any CoreAPI
    @ObservationIgnored private let authenticate: @MainActor (BeginSignInResponse.Web) async -> FinishSignInRequest

    /// authenticate is the platform's web sign-in: it takes the core's authorization URL and answers what
    /// FinishSignIn takes, a redirect to hand over or the person backing out.
    init(
        core: any CoreAPI, offersGoogle: Bool, offersDev: Bool,
        authenticate: @escaping @MainActor (BeginSignInResponse.Web) async -> FinishSignInRequest,
        state: State = .idle
    ) {
        self.core = core
        self.offersGoogle = offersGoogle
        self.offersDev = offersDev
        self.authenticate = authenticate
        self.state = state
    }

    func signInWithGoogle() async {
        await signIn(provider: .google, via: .web) { begun in
            guard case .web(let web) = begun else { return .web(FinishSignInRequest.Web()) }
            return await self.authenticate(web)
        }
    }

    /// The dev provider signs in the core alone: the nonce the core answers goes unused, and Finish takes no token.
    func signInAsDev() async {
        await signIn(provider: .dev, via: .native) { _ in .native(FinishSignInRequest.Native()) }
    }

    private func signIn(
        provider: SignInProvider, via: SignInVia, answer: (BeginSignInResponse) async -> FinishSignInRequest
    ) async {
        guard state != .signingIn else { return }
        state = .signingIn
        do {
            let begun = try await core.beginSignIn(BeginSignInRequest(provider: provider, via: via, purpose: .signIn))
            let finished = try await core.finishSignIn(await answer(begun))
            switch finished {
            case .signedIn:
                state = .idle
            case .failed(let failed):
                state = Self.readFailure(failed.reason)
            }
        } catch {
            // A call the core refused to take: this build offers no such sign-in, or the core is not ready for one.
            state = .refused
        }
    }

    /// Backing out changes nothing the person sees.
    private static func readFailure(_ reason: SignInFailure) -> State {
        switch reason {
        case .canceled: .idle
        case .refused: .refused
        case .unreachable: .unreachable
        }
    }
}
