import CoreClient
import Synchronization
import Testing

@testable import SignIn

/// The sign-in model over the core's generated fake: what it asks the core to begin and finish, and what the screen
/// shows after each answer.
@MainActor struct SignInModelTests {
    private let web = BeginSignInResponse.Web(
        authorizationUrl: "https://accounts.example/auth", callbackScheme: "com.example.app")

    @Test func googleBeginsAWebSignInAndFinishesWithWhatThePlatformAnswers() async {
        let begun = Mutex<[BeginSignInRequest]>([])
        let finished = Mutex<[FinishSignInRequest]>([])
        let redirect = FinishSignInRequest.web(FinishSignInRequest.Web(callbackUrl: "com.example.app:/cb?code=c"))
        let opened = Mutex<[BeginSignInResponse.Web]>([])
        var core = FakeCoreAPI()
        core.onBeginSignIn = { request in
            begun.withLock { $0.append(request) }
            return .web(web)
        }
        core.onFinishSignIn = { request in
            finished.withLock { $0.append(request) }
            return .signedIn(FinishSignInResponse.SignedIn())
        }
        let model = makeModel(core) { page in
            opened.withLock { $0.append(page) }
            return redirect
        }

        await model.signInWithGoogle()

        #expect(begun.withLock { $0 } == [BeginSignInRequest(provider: .google, via: .web, purpose: .signIn)])
        #expect(opened.withLock { $0 } == [web])
        #expect(finished.withLock { $0 } == [redirect])
        #expect(model.state == .idle)
    }

    @Test func backingOutLeavesTheScreenAsItWas() async {
        var core = FakeCoreAPI()
        core.onBeginSignIn = { _ in .web(web) }
        core.onFinishSignIn = { request in
            #expect(request == .canceled)
            return .failed(FinishSignInResponse.Failed(reason: .canceled))
        }
        let model = makeModel(core) { _ in .canceled }

        await model.signInWithGoogle()

        #expect(model.state == .idle)
    }

    @Test func aRefusalAndAnUnreachableServerEachSayWhy() async {
        for (reason, shown) in [(SignInFailure.refused, SignInModel.State.refused), (.unreachable, .unreachable)] {
            var core = FakeCoreAPI()
            core.onBeginSignIn = { _ in .web(web) }
            core.onFinishSignIn = { _ in .failed(FinishSignInResponse.Failed(reason: reason)) }
            let model = makeModel(core) { _ in .web(FinishSignInRequest.Web()) }

            await model.signInWithGoogle()

            #expect(model.state == shown)
        }
    }

    @Test func aBuildTheCoreCannotSignInWithShowsARefusal() async {
        let model = makeModel(FakeCoreAPI()) { _ in .canceled }

        await model.signInWithGoogle()

        #expect(model.state == .refused)
    }

    @Test func aSignInAfterAFailureTapsAgain() async {
        let answers = Mutex([FinishSignInResponse.failed(.init(reason: .unreachable)), .signedIn(.init())])
        var core = FakeCoreAPI()
        core.onBeginSignIn = { _ in .web(web) }
        core.onFinishSignIn = { _ in answers.withLock { $0.removeFirst() } }
        let model = makeModel(core) { _ in .web(FinishSignInRequest.Web()) }

        await model.signInWithGoogle()
        #expect(model.state == .unreachable)
        await model.signInWithGoogle()

        #expect(model.state == .idle)
    }

    @Test func theDevProviderSignsInTheCoreAloneWithNoToken() async {
        let begun = Mutex<[BeginSignInRequest]>([])
        let finished = Mutex<[FinishSignInRequest]>([])
        var core = FakeCoreAPI()
        core.onBeginSignIn = { request in
            begun.withLock { $0.append(request) }
            return .native(BeginSignInResponse.Native(nonceDigest: "ignored"))
        }
        core.onFinishSignIn = { request in
            finished.withLock { $0.append(request) }
            return .signedIn(FinishSignInResponse.SignedIn())
        }
        let model = makeModel(core) { _ in .canceled }

        await model.signInAsDev()

        #expect(begun.withLock { $0 } == [BeginSignInRequest(provider: .dev, via: .native, purpose: .signIn)])
        #expect(finished.withLock { $0 } == [.native(FinishSignInRequest.Native())])
    }

    @Test func aTapWhileASignInRunsStartsNoSecondOne() async {
        let (started, start) = AsyncStream<Void>.makeStream()
        let (release, answer) = AsyncStream<Void>.makeStream()
        let begun = Mutex<[BeginSignInRequest]>([])
        var core = FakeCoreAPI()
        core.onBeginSignIn = { request in
            begun.withLock { $0.append(request) }
            start.yield()
            for await _ in release { break }
            return .web(web)
        }
        core.onFinishSignIn = { _ in .failed(FinishSignInResponse.Failed(reason: .canceled)) }
        let model = makeModel(core) { _ in .canceled }

        let first = Task { await model.signInWithGoogle() }
        for await _ in started { break }
        #expect(model.state == .signingIn)
        await model.signInWithGoogle()
        answer.yield()
        await first.value

        #expect(begun.withLock { $0 } == [BeginSignInRequest(provider: .google, via: .web, purpose: .signIn)])
    }

    private func makeModel(
        _ core: FakeCoreAPI, authenticate: @escaping @MainActor (BeginSignInResponse.Web) async -> FinishSignInRequest
    ) -> SignInModel {
        SignInModel(core: core, offersGoogle: true, offersDev: true, authenticate: authenticate)
    }
}
