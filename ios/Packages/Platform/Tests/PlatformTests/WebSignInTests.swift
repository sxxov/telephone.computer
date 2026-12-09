import AuthenticationServices
import CoreClient
import Foundation
import Platform
import Testing

/// What the web authentication session's completion means to the core.
struct WebSignInTests {
    @Test func theSessionsCancelIsCanceled() {
        let backedOut = ASWebAuthenticationSessionError(.canceledLogin)

        #expect(WebSignIn.readSessionResult(callback: nil, error: backedOut) == .canceled)
    }

    @Test func aRedirectIsHandedOverWhole() throws {
        let redirect = try #require(URL(string: "com.googleusercontent.apps.fixture:/oauth2callback?code=c&state=s"))

        let result = WebSignIn.readSessionResult(callback: redirect, error: nil)

        #expect(result == .web(FinishSignInRequest.Web(callbackUrl: redirect.absoluteString)))
    }

    @Test func aSessionThatFailedOtherwiseGivesTheCoreNothingToAccept() {
        let failed = ASWebAuthenticationSessionError(.presentationContextNotProvided)

        let result = WebSignIn.readSessionResult(callback: nil, error: failed)

        #expect(result == .web(FinishSignInRequest.Web(callbackUrl: "")))
    }
}
