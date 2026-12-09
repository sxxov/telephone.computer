package computer.telephone.feature.signin

import android.content.Context
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import computer.telephone.core.client.SignInFailure
import computer.telephone.design.system.ActionButton
import computer.telephone.design.system.ContentSwitch
import computer.telephone.design.system.Prominence
import computer.telephone.design.system.ProviderButton
import computer.telephone.design.system.ScreenPreviews
import computer.telephone.design.system.TelephoneTheme
import computer.telephone.design.system.Tokens

// SignInScreen is the host of the sign-in the root draws while the session is signed out: it ties model's state to the
// screen, and gives a Google tap the activity context Credential Manager's sheet needs, through makeCredentials. It
// makes the model idle again on entry: the root may have left the screen before the core answered a sign-in, which
// leaves "Signing in…" behind for the next time the session ends.
@Composable
fun SignInScreen(
    model: SignInViewModel,
    offer: SignInOffer,
    makeCredentials: (Context) -> GoogleCredentials = { CredentialManagerGoogle(it, offer.googleWebClientId) },
) {
    val state by model.state.collectAsState()
    val context = LocalContext.current
    LaunchedEffect(model) { model.reset() }
    SignInContent(
        state = state,
        offer = offer,
        onContinueWithGoogle = { model.continueWithGoogle(makeCredentials(context)) },
        onSignInAsDev = model::signInAsDev,
    )
}

// SignInContent draws the sign-in: the buttons at the foot, the person's thumb, with the terms line above them. While
// an attempt runs, "Signing in…" is drawn in the terms line's place and the terms line keeps its room, so the buttons
// never move (C146). A failure is one line in the room above, which the buttons do not depend on.
@Composable
fun SignInContent(
    state: SignInState,
    offer: SignInOffer,
    onContinueWithGoogle: () -> Unit,
    onSignInAsDev: () -> Unit,
) {
    val colors = TelephoneTheme.colors
    Scaffold(containerColor = colors.surfaceScreenBase) { bars ->
        Box(Modifier.fillMaxSize().padding(bars).padding(horizontal = Tokens.Layout.actionArea)) {
            Box(Modifier.align(Alignment.Center)) {
                ContentSwitch(state.failure) { failure -> if (failure != null) Failure(failure) }
            }
            Column(
                modifier = Modifier.align(Alignment.BottomCenter),
                verticalArrangement = Arrangement.spacedBy(Tokens.Layout.item),
            ) {
                ExplainerSlot(state.signingIn, offer)
                if (offer.googleWebClientId.isEmpty()) {
                    Text(
                        stringResource(R.string.sign_in_google_unavailable),
                        modifier = Modifier.fillMaxWidth(),
                        style = Tokens.Typography.supporting,
                        color = colors.textSecondary,
                        textAlign = TextAlign.Center,
                    )
                } else {
                    ProviderButton(
                        title = stringResource(R.string.sign_in_continue_with_google),
                        mark = { GoogleMark() },
                        onClick = onContinueWithGoogle,
                        enabled = !state.signingIn,
                    )
                }
                if (offer.devAvailable) {
                    ActionButton(
                        title = stringResource(R.string.sign_in_as_dev),
                        onClick = onSignInAsDev,
                        prominence = Prominence.Secondary,
                        enabled = !state.signingIn,
                    )
                }
                Spacer(Modifier.height(Tokens.Space.x4))
            }
        }
    }
}

// Failure is why the last attempt did not sign the person in, in one line.
@Composable
private fun Failure(failure: SignInFailure) {
    val words =
        when (failure) {
            SignInFailure.UNREACHABLE -> R.string.sign_in_unreachable
            SignInFailure.CANCELED, SignInFailure.REFUSED -> R.string.sign_in_refused
        }
    Text(
        stringResource(words),
        style = Tokens.Typography.body,
        color = TelephoneTheme.colors.statusFailure,
        textAlign = TextAlign.Center,
    )
}

@Composable
private fun GoogleMark() {
    Image(
        painterResource(R.drawable.google_logo),
        contentDescription = null,
        modifier = Modifier.size(Tokens.Size.iconStandalone),
    )
}

private val PREVIEW_OFFER =
    SignInOffer(
        googleWebClientId = "web-client",
        devAvailable = false,
        termsUrl = "https://t.test/terms",
        privacyUrl = "https://t.test/privacy",
    )

@ScreenPreviews
@Composable
private fun SignInScreenPreview() {
    TelephoneTheme { SignInContent(SignInState(), PREVIEW_OFFER, onContinueWithGoogle = {}, onSignInAsDev = {}) }
}

@ScreenPreviews
@Composable
private fun SignInScreenSigningInPreview() {
    TelephoneTheme {
        SignInContent(SignInState(signingIn = true), PREVIEW_OFFER, onContinueWithGoogle = {}, onSignInAsDev = {})
    }
}

@ScreenPreviews
@Composable
private fun SignInScreenRefusedPreview() {
    TelephoneTheme {
        SignInContent(SignInState(failure = SignInFailure.REFUSED), PREVIEW_OFFER, onContinueWithGoogle = {
        }, onSignInAsDev = {})
    }
}

@ScreenPreviews
@Composable
private fun SignInScreenUnreachablePreview() {
    TelephoneTheme {
        SignInContent(SignInState(failure = SignInFailure.UNREACHABLE), PREVIEW_OFFER, onContinueWithGoogle = {
        }, onSignInAsDev = {})
    }
}

@ScreenPreviews
@Composable
private fun SignInScreenDevPreview() {
    TelephoneTheme {
        SignInContent(
            SignInState(),
            PREVIEW_OFFER.copy(devAvailable = true),
            onContinueWithGoogle = {},
            onSignInAsDev = {},
        )
    }
}
