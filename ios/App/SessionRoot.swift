import CoreClient
import Features
import Platform
import SwiftUI

/// SessionRoot is the one place the core's session picks what the window draws: Sign In while signed out, the
/// navigation stack once signed in or when the build has no server. A sign-in, a sign-out, a revoked device and a
/// deleted account all change the one state it follows, so no screen swaps the root itself.
struct SessionRoot: View {
    let core: any CoreAPI
    let build: BuildConfiguration
    @State private var model: SessionModel
    @State private var webSignIn = WebSignIn()
    /// Counts the person's taps on Try again, each of which follows the session again.
    @State private var attempt = 0

    init(core: any CoreAPI, build: BuildConfiguration) {
        self.core = core
        self.build = build
        _model = State(initialValue: SessionModel(core: core))
    }

    var body: some View {
        Group {
            switch model.root {
            case .waiting:
                // The launch screen's colour, until the core says whether anyone is signed in: a signed-in phone never
                // shows Sign In for a moment.
                Color(uiColor: .systemBackground).ignoresSafeArea()
            case .signIn:
                SignInScreen(
                    core: core, offersGoogle: build.identity != nil, offersDev: build.offersDevSignIn,
                    legal: SignInLegal(terms: build.termsURL, privacy: build.privacyURL),
                    authenticate: { await webSignIn.signIn($0) })
            case .inside:
                RouteStack(core: core)
            case .failed:
                ContentUnavailableView {
                    Label("telephone could not read your session", systemImage: "exclamationmark.triangle")
                } actions: {
                    Button("Try again") { attempt += 1 }
                }
            }
        }
        .task(id: attempt) { await model.observe() }
    }
}
