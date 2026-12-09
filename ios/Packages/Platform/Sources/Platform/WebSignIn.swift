import AuthenticationServices
import CoreClient
import Synchronization
import UIKit

/// WebSignIn runs the system's web authentication session for the core's authorization URL and answers what the core's
/// FinishSignIn takes. It shares Safari's cookies (prefersEphemeralWebBrowserSession is false), so a person already
/// signed in to Google at Safari picks their account with one tap after the system's "wants to use google.com" alert.
/// The callback URL carries the authorization code: it goes from the session to the answer and nowhere else.
@MainActor
public final class WebSignIn: NSObject, ASWebAuthenticationPresentationContextProviding {
    private var session: ASWebAuthenticationSession?
    private var scene: UIWindowScene?

    override public init() {}

    /// Opens the authorization URL and waits for the redirect to the callback scheme, or for the person to back out.
    public func signIn(_ web: BeginSignInResponse.Web) async -> FinishSignInRequest {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        guard let url = URL(string: web.authorizationUrl), let scene = scenes.first else {
            return Self.readSessionResult(callback: nil, error: nil)
        }
        self.scene = scene
        return await withCheckedContinuation { continuation in
            let answer = OneAnswer(continuation)
            let scheme = ASWebAuthenticationSession.Callback.customScheme(web.callbackScheme)
            let session = ASWebAuthenticationSession(url: url, callback: scheme) { callback, error in
                answer.give(Self.readSessionResult(callback: callback, error: error))
            }
            session.presentationContextProvider = self
            session.prefersEphemeralWebBrowserSession = false
            self.session = session
            if !session.start() {
                answer.give(Self.readSessionResult(callback: nil, error: nil))
            }
        }
    }

    /// What the session's completion means to the core. The person backing out, at the system's alert or on the
    /// provider's page, is CANCELED. A redirect is handed over whole, for the core to read: the provider's own denial
    /// comes back as one. A session that failed any other way gives the core a callback with nothing in it, which it
    /// refuses, so the person sees a failure and taps again.
    nonisolated public static func readSessionResult(callback: URL?, error: (any Error)?) -> FinishSignInRequest {
        if let error = error as? ASWebAuthenticationSessionError, error.code == .canceledLogin {
            return .canceled
        }
        return .web(FinishSignInRequest.Web(callbackUrl: callback?.absoluteString ?? ""))
    }

    public func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        guard let scene else { preconditionFailure("the session starts with a scene") }
        return scene.keyWindow ?? ASPresentationAnchor(windowScene: scene)
    }
}

/// OneAnswer resumes its continuation once. A session that fails to start may also call its completion handler, and
/// the header does not promise it never does, so whichever comes second is dropped.
private final class OneAnswer: Sendable {
    private let continuation: Mutex<CheckedContinuation<FinishSignInRequest, Never>?>

    init(_ continuation: CheckedContinuation<FinishSignInRequest, Never>) {
        self.continuation = Mutex(continuation)
    }

    func give(_ request: FinishSignInRequest) {
        continuation.withLock { pending in
            pending?.resume(returning: request)
            pending = nil
        }
    }
}
