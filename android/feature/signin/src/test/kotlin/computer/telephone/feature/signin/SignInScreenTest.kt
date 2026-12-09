package computer.telephone.feature.signin

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.printToString
import computer.telephone.core.client.BeginSignInRequest
import computer.telephone.core.client.BeginSignInResponse
import computer.telephone.core.client.FakeCoreAPI
import computer.telephone.core.client.FinishSignInRequest
import computer.telephone.core.client.FinishSignInResponse
import computer.telephone.core.client.SignInFailure
import computer.telephone.core.client.SignInProvider
import computer.telephone.core.client.SignInPurpose
import computer.telephone.core.client.SignInVia
import computer.telephone.design.system.TelephoneTheme
import kotlinx.coroutines.CompletableDeferred
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

// The sign-in screen over a fake core: what a person sees for each way an attempt ends, and what the core is handed.
@RunWith(RobolectricTestRunner::class)
class SignInScreenTest {
    @get:Rule
    val compose = createComposeRule()

    private val offer =
        SignInOffer(
            googleWebClientId = "web-client",
            devAvailable = true,
            termsUrl = "https://t.test/terms",
            privacyUrl = "https://t.test/privacy",
        )
    private val begins = mutableListOf<BeginSignInRequest>()
    private val finishes = mutableListOf<FinishSignInRequest>()
    private val core =
        FakeCoreAPI().apply {
            onBeginSignIn = { request ->
                begins += request
                BeginSignInResponse.Native(nonceDigest = "digest")
            }
            onFinishSignIn = { request ->
                finishes += request
                when (request) {
                    FinishSignInRequest.Canceled -> FinishSignInResponse.Failed(SignInFailure.CANCELED)
                    else -> FinishSignInResponse.SignedIn(givenName = "")
                }
            }
        }

    private fun showScreen(credentials: GoogleCredentials) {
        val model = SignInViewModel(core)
        compose.setContent { TelephoneTheme { SignInScreen(model, offer) { credentials } } }
    }

    @Test
    fun aCanceledAnswerLeavesTheScreenAsItWas() {
        showScreen { FinishSignInRequest.Canceled }
        val before = compose.onRoot().printToString()
        compose.onNodeWithText("Continue with Google").performClick()
        compose.waitForIdle()
        assertEquals(before, compose.onRoot().printToString())
        compose.onNodeWithText("Continue with Google").assertIsEnabled()
        assertEquals(listOf<FinishSignInRequest>(FinishSignInRequest.Canceled), finishes)
    }

    @Test
    fun theCoreIsAskedToSignInWithGoogleNativelyAndGivenTheCredentialsToken() {
        val credentials =
            GoogleCredentials { digest ->
                FinishSignInRequest.Native(idToken = "token-for-$digest", givenName = "Sam")
            }
        showScreen(credentials)
        compose.onNodeWithText("Continue with Google").performClick()
        compose.waitForIdle()
        assertEquals(listOf(BeginSignInRequest(SignInProvider.GOOGLE, SignInVia.NATIVE, SignInPurpose.SIGN_IN)), begins)
        assertEquals(listOf<FinishSignInRequest>(FinishSignInRequest.Native("token-for-digest", "Sam")), finishes)
    }

    @Test
    fun theButtonsWaitWhileAnAttemptRunsAndSigningInTakesTheTermsLinesPlace() {
        val asking = CompletableDeferred<FinishSignInRequest>()
        showScreen { asking.await() }
        compose.onNodeWithText("Continue with Google").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Continue with Google").assertIsNotEnabled()
        compose.onNodeWithText("Sign in as dev").assertIsNotEnabled()
        compose.onNodeWithText("Signing in…").assertExists()
        asking.complete(FinishSignInRequest.Canceled)
        compose.waitForIdle()
        compose.onNodeWithText("Continue with Google").assertIsEnabled()
    }

    @Test
    fun aRefusalSaysSoInOneLineAndAllowsAnotherTap() {
        showScreen { throw GoogleSignInFailedException(SignInFailure.REFUSED) }
        compose.onNodeWithText("Continue with Google").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("That sign-in did not work. Try again.").assertExists()
        compose.onNodeWithText("Continue with Google").assertIsEnabled()
    }

    @Test
    fun theCoresUnreachableAnswerSaysItCannotReachUs() {
        core.onFinishSignIn = { FinishSignInResponse.Failed(SignInFailure.UNREACHABLE) }
        showScreen { FinishSignInRequest.Native(idToken = "token", givenName = "") }
        compose.onNodeWithText("Continue with Google").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("We cannot reach telephone. Check your connection and try again.").assertExists()
        compose.onNodeWithText("Continue with Google").assertIsEnabled()
    }

    @Test
    fun theDevButtonSignsInThroughTheCoreWithNoTokenOfTheApps() {
        showScreen { error("the dev button asks no credential") }
        compose.onNodeWithText("Sign in as dev").performClick()
        compose.waitForIdle()
        assertEquals(listOf(BeginSignInRequest(SignInProvider.DEV, SignInVia.NATIVE, SignInPurpose.SIGN_IN)), begins)
        assertEquals(listOf<FinishSignInRequest>(FinishSignInRequest.Native()), finishes)
    }

    // The core starts the session before its answer reaches the app, so the root can leave the screen with the attempt
    // still running; the next time the session ends, the person is offered the buttons again.
    @Test
    fun aSignedInAnswerLeavesNothingBehindForTheNextSignOut() {
        val answer = CompletableDeferred<FinishSignInResponse>()
        core.onFinishSignIn = { answer.await() }
        val model = SignInViewModel(core)
        var shown by mutableStateOf(true)
        compose.setContent {
            TelephoneTheme { if (shown) SignInScreen(model, offer) { GoogleCredentials { error("not asked") } } }
        }
        compose.onNodeWithText("Sign in as dev").performClick()
        shown = false
        compose.waitForIdle()
        answer.complete(FinishSignInResponse.SignedIn(givenName = ""))
        compose.waitForIdle()
        shown = true
        compose.waitForIdle()
        compose.onNodeWithText("Sign in as dev").assertIsEnabled()
        compose.onNodeWithText("Continue with Google").assertIsEnabled()
    }
}
