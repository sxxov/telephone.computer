package computer.telephone.feature.signin

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import computer.telephone.core.client.BeginSignInRequest
import computer.telephone.core.client.BeginSignInResponse
import computer.telephone.core.client.CoreAPI
import computer.telephone.core.client.FinishSignInRequest
import computer.telephone.core.client.FinishSignInResponse
import computer.telephone.core.client.SignInFailure
import computer.telephone.core.client.SignInProvider
import computer.telephone.core.client.SignInPurpose
import computer.telephone.core.client.SignInVia
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

// SignInState is what the screen draws. A person who backed out leaves it as it was, so it names no cancellation.
data class SignInState(
    // An attempt is under way: the buttons wait, and "Signing in…" takes the terms line's place.
    val signingIn: Boolean = false,
    // Why the last attempt ended, REFUSED or UNREACHABLE; none while one runs or before the first.
    val failure: SignInFailure? = null,
)

// SignInViewModel runs one sign-in attempt at a time through the core, which makes the nonce, sends SignIn and starts
// the session: the app only hands the core what the platform answers. Once the session starts, the root stops drawing
// this screen on its own, from the core's ObserveSession, so a signed-in answer changes nothing here.
class SignInViewModel(
    private val core: CoreAPI,
) : ViewModel() {
    private val current = MutableStateFlow(SignInState())
    private var attempt: Job? = null

    val state: StateFlow<SignInState> = current.asStateFlow()

    fun continueWithGoogle(credentials: GoogleCredentials) {
        begin(SignInProvider.GOOGLE) { nonceDigest -> credentials.ask(nonceDigest) }
    }

    // signInAsDev is the local dev server's sign-in: the core signs a dev token itself and ignores any the app hands
    // it.
    fun signInAsDev() {
        begin(SignInProvider.DEV) { FinishSignInRequest.Native() }
    }

    // reset makes the screen idle again once it leaves the screen, unless an attempt is still running, as it is through
    // a rotation.
    fun reset() {
        if (attempt?.isActive != true) current.value = SignInState()
    }

    private fun begin(
        provider: SignInProvider,
        answer: suspend (nonceDigest: String) -> FinishSignInRequest,
    ) {
        if (attempt?.isActive == true) return
        current.value = SignInState(signingIn = true)
        attempt =
            viewModelScope.launch {
                val started = core.beginSignIn(BeginSignInRequest(provider, SignInVia.NATIVE, SignInPurpose.SIGN_IN))
                val nonceDigest = (started as BeginSignInResponse.Native).nonceDigest
                val request =
                    try {
                        answer(nonceDigest)
                    } catch (failed: GoogleSignInFailedException) {
                        core.finishSignIn(FinishSignInRequest.Canceled)
                        current.value = SignInState(failure = failed.reason)
                        return@launch
                    }
                current.value = settle(core.finishSignIn(request))
            }
    }

    // settle is the state after the core's answer. A signed-in one stays "signing in" until the root leaves the screen.
    private fun settle(answer: FinishSignInResponse): SignInState {
        if (answer !is FinishSignInResponse.Failed) return SignInState(signingIn = true)
        return if (answer.reason == SignInFailure.CANCELED) SignInState() else SignInState(failure = answer.reason)
    }
}
