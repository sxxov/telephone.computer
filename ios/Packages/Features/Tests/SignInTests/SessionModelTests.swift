import CoreClient
import Testing

@testable import SignIn

/// The root's decision over the core's session stream.
@MainActor struct SessionModelTests {
    @Test func theRootWaitsUntilTheCoreSaysWhetherAnyoneIsSignedIn() {
        let model = SessionModel(core: FakeCoreAPI())

        #expect(model.root == .waiting)
    }

    @Test func eachSessionStateDecidesTheRoot() async {
        let states: [(SessionState, SessionModel.Root)] = [
            (.signedOut, .signIn), (.noServer, .inside), (.signedIn(SessionState.SignedIn(provider: .google)), .inside),
        ]
        for (state, root) in states {
            let model = SessionModel(core: makeCore(streaming: [state]))

            await model.observe()

            #expect(model.root == root)
        }
    }

    @Test func aSignOutAfterASignInBringsSignInBack() async {
        let model = SessionModel(
            core: makeCore(streaming: [.signedIn(SessionState.SignedIn(provider: .dev)), .signedOut]))

        await model.observe()

        #expect(model.root == .signIn)
    }

    @Test func aStreamThatFailedLeavesTheRootToTryAgain() async {
        var core = FakeCoreAPI()
        core.onObserveSession = {
            AsyncThrowingStream { $0.finish(throwing: CoreAPIError.malformed("core.v1.ObserveSessionResponse")) }
        }
        let model = SessionModel(core: core)

        await model.observe()

        #expect(model.root == .failed)
    }

    private func makeCore(streaming states: [SessionState]) -> FakeCoreAPI {
        var core = FakeCoreAPI()
        core.onObserveSession = {
            AsyncThrowingStream { stream in
                stream.yield(.snapshot([SessionRow(key: "session", state: states[0])]))
                for state in states.dropFirst() {
                    stream.yield(
                        .changes(
                            rows: [SessionRow(key: "session", state: state)],
                            [.update(RowChange.Update(row: 0))]))
                }
                stream.finish()
            }
        }
        return core
    }
}
