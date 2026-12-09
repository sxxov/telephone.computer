package computer.telephone.feature.signin

import android.content.Context
import androidx.credentials.Credential
import androidx.credentials.CredentialManager
import androidx.credentials.CredentialOption
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.exceptions.GetCredentialInterruptedException
import androidx.credentials.exceptions.NoCredentialException
import com.google.android.libraries.identity.googleid.GetGoogleIdOption
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import com.google.android.libraries.identity.googleid.GoogleIdTokenParsingException
import computer.telephone.core.client.FinishSignInRequest
import computer.telephone.core.client.SignInFailure

// GoogleCredentials asks the person's Google account for an ID token that carries nonceDigest. It answers what the
// core's FinishSignIn takes: the credential's token and given name, or the person's backing out. The token goes from
// here to the core and nowhere else, so no type of this module holds it past the answer.
fun interface GoogleCredentials {
    // ask answers Canceled when the person backed out, and throws GoogleSignInFailedException for any other end.
    suspend fun ask(nonceDigest: String): FinishSignInRequest
}

// GoogleSignInFailedException is Google's answer when it signed no one in, as the core would name the failure.
class GoogleSignInFailedException(
    val reason: SignInFailure,
    cause: Throwable? = null,
) : Exception("Google signed no one in", cause)

// CredentialManagerGoogle is Credential Manager's "Sign in with Google" sheet over context, an activity's: the sheet
// shows every Google account on the phone, not only those that signed in here before, and Google's own flow adds one
// where there is none. serverClientId is the Web client id, which the token's audience names.
class CredentialManagerGoogle(
    private val context: Context,
    private val serverClientId: String,
) : GoogleCredentials {
    override suspend fun ask(nonceDigest: String): FinishSignInRequest {
        val credential =
            try {
                fetchCredential(nonceDigest)
            } catch (failure: GetCredentialException) {
                return answerFailure(failure)
            }
        if (credential !is CustomCredential ||
            credential.type != GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL
        ) {
            throw GoogleSignInFailedException(SignInFailure.REFUSED)
        }
        val google =
            try {
                GoogleIdTokenCredential.createFrom(credential.data)
            } catch (malformed: GoogleIdTokenParsingException) {
                throw GoogleSignInFailedException(SignInFailure.REFUSED, malformed)
            }
        return FinishSignInRequest.Native(idToken = google.idToken, givenName = google.givenName.orEmpty())
    }

    // fetchCredential asks for an account of the phone's. A phone with no Google account has nothing to list, so
    // Google's own button flow then takes the person through adding one.
    private suspend fun fetchCredential(nonceDigest: String): Credential =
        try {
            askCredentialManager(
                GetGoogleIdOption
                    .Builder()
                    .setFilterByAuthorizedAccounts(false)
                    .setServerClientId(serverClientId)
                    .setNonce(nonceDigest)
                    .build(),
            )
        } catch (expected: NoCredentialException) {
            askCredentialManager(GetSignInWithGoogleOption.Builder(serverClientId).setNonce(nonceDigest).build())
        }

    private suspend fun askCredentialManager(option: CredentialOption): Credential {
        val request = GetCredentialRequest.Builder().addCredentialOption(option).build()
        return CredentialManager.create(context).getCredential(context, request).credential
    }

    // answerFailure is Canceled for a person who backed out, and throws for any other end: Credential Manager's
    // interruption is a connection the person can retry, every other refusal is Google's.
    private fun answerFailure(failure: GetCredentialException): FinishSignInRequest {
        if (failure is GetCredentialCancellationException) return FinishSignInRequest.Canceled
        val reason =
            if (failure is GetCredentialInterruptedException) SignInFailure.UNREACHABLE else SignInFailure.REFUSED
        throw GoogleSignInFailedException(reason, failure)
    }
}
