import CoreClient
import Platform
import SignIn
import SwiftUI

/// SessionRoot draws what SessionModel.root says, and follows the session again when the person taps Try again.
struct SessionRoot: View {
    let core: any CoreAPI
    let build: BuildConfiguration
    @State private var model: SessionModel
    @State private var webSignIn = WebSignIn()
    @State private var tryAgainTaps = 0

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
                    Button("Try again") { tryAgainTaps += 1 }
                }
            }
        }
        .task(id: tryAgainTaps) { await model.observe() }
    }
}
