import CoreClient
import DesignSystem
import SwiftUI

/// SignInLegal is where the terms line's two pages are. A build with no pages, as the first builds have, shows no line.
public struct SignInLegal: Sendable {
    let terms: URL
    let privacy: URL

    public init?(terms: URL?, privacy: URL?) {
        guard let terms, let privacy else { return nil }
        self.terms = terms
        self.privacy = privacy
    }
}

/// SignInScreen is the app's first screen while no one is signed in: Continue with Google, and "Sign in as dev" in a
/// build that holds the local server's key. Nothing asks for an email or a password. Under the buttons one line holds
/// the terms, or the wait ("Signing in…"), or why the last attempt failed, each in the same place, so the buttons never
/// move under a finger (C146). Backing out leaves the screen as it was.
public struct SignInScreen: View {
    @State private var model: SignInModel
    private let legal: SignInLegal?

    /// authenticate is the platform's web sign-in, which takes the core's authorization URL and answers FinishSignIn's
    /// request.
    public init(
        core: any CoreAPI, offersGoogle: Bool, offersDev: Bool, legal: SignInLegal?,
        authenticate: @escaping @MainActor (BeginSignInResponse.Web) async -> FinishSignInRequest
    ) {
        _model = State(
            initialValue: SignInModel(
                core: core, offersGoogle: offersGoogle, offersDev: offersDev, authenticate: authenticate))
        self.legal = legal
    }

    fileprivate init(model: SignInModel, legal: SignInLegal?) {
        _model = State(initialValue: model)
        self.legal = legal
    }

    public var body: some View {
        VStack(spacing: Tokens.Layout.section) {
            Spacer()
            Text("telephone")
                .font(Tokens.Typography.screenTitle)
                .foregroundStyle(.textPrimary)
            Spacer()
            VStack(spacing: Tokens.Space.x6) {
                line
                VStack(spacing: Tokens.Layout.item) {
                    buttons
                }
            }
        }
        .padding(.horizontal, Tokens.Layout.actionArea)
        .padding(.bottom, Tokens.Layout.actionArea)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(.surfaceScreenBase)
        .telephoneTheme()
        .onChange(of: model.state) { _, state in
            if let words = SignInWords.readFailure(state) {
                AccessibilityNotification.Announcement(words).post()
            }
        }
    }

    /// The terms, the wait and the failure share one place, each laid out and only one seen, so the line is as tall as
    /// the tallest and nothing around it moves when the one shown changes.
    private var line: some View {
        ZStack {
            Text(SignInWords.makeTerms(legal))
                .show(when: model.state == .idle && legal != nil)
            Text(SignInWords.signingIn)
                .show(when: model.state == .signingIn)
            Text(SignInWords.readFailure(model.state) ?? SignInWords.refused)
                .foregroundStyle(.statusFailure)
                .show(when: SignInWords.readFailure(model.state) != nil)
        }
        .font(Tokens.Typography.caption)
        .foregroundStyle(.textSecondary)
        .multilineTextAlignment(.center)
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity)
    }

    @ViewBuilder
    private var buttons: some View {
        if model.offersGoogle {
            ProviderButton(SignInWords.google, provider: .google) {
                Task { await model.signInWithGoogle() }
            }
        } else {
            Text(SignInWords.googleUnavailable)
                .font(Tokens.Typography.supporting)
                .foregroundStyle(.textSecondary)
        }
        if model.offersDev {
            Button {
                Task { await model.signInAsDev() }
            } label: {
                Text(SignInWords.dev)
                    .font(Tokens.Typography.smallButton)
                    .frame(maxWidth: .infinity, minHeight: Tokens.Size.hit)
                    .contentShape(.rect)
            }
        }
    }
}

#if DEBUG
    private let previewLegal = SignInLegal(
        terms: URL(string: "https://telephone.test/terms"), privacy: URL(string: "https://telephone.test/privacy"))

    private func makeSignInPreview(
        offersGoogle: Bool = true, offersDev: Bool = false, state: SignInModel.State = .idle
    ) -> SignInScreen {
        let model = SignInModel(
            core: FakeCoreAPI(), offersGoogle: offersGoogle, offersDev: offersDev,
            authenticate: { _ in .canceled }, state: state)
        return SignInScreen(model: model, legal: previewLegal)
    }

    /// The screen as a person first meets it: the terms line over Continue with Google.
    public struct SignInScreenIdle: View {
        public init() {}

        public var body: some View { makeSignInPreview() }
    }

    /// The screen while a sign-in runs: "Signing in…" where the terms were, both buttons held.
    public struct SignInScreenSigningIn: View {
        public init() {}

        public var body: some View { makeSignInPreview(state: .signingIn) }
    }

    /// The screen after a provider's or our server's refusal.
    public struct SignInScreenRefused: View {
        public init() {}

        public var body: some View { makeSignInPreview(state: .refused) }
    }

    /// The screen after an attempt nothing answered.
    public struct SignInScreenUnreachable: View {
        public init() {}

        public var body: some View { makeSignInPreview(state: .unreachable) }
    }

    /// The screen in a build that holds the local server's dev key.
    public struct SignInScreenDev: View {
        public init() {}

        public var body: some View { makeSignInPreview(offersDev: true) }
    }

    /// The screen in a build with no Google client: the line that says so, and the dev button alone.
    public struct SignInScreenNoGoogle: View {
        public init() {}

        public var body: some View { makeSignInPreview(offersGoogle: false, offersDev: true) }
    }

    #Preview("Idle") { SignInScreenIdle() }
    #Preview("SigningIn") { SignInScreenSigningIn() }
    #Preview("Refused") { SignInScreenRefused() }
    #Preview("Unreachable") { SignInScreenUnreachable() }
    #Preview("Dev") { SignInScreenDev() }
    #Preview("NoGoogle") { SignInScreenNoGoogle() }
#endif
