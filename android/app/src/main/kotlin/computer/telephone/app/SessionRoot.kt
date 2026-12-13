package computer.telephone.app

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import computer.telephone.core.client.CoreAPI
import computer.telephone.core.client.SessionState
import computer.telephone.core.client.foldRows
import computer.telephone.feature.signin.SignInOffer
import computer.telephone.feature.signin.SignInScreen
import computer.telephone.feature.signin.SignInViewModel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.mapNotNull

// observeSessionState is the core's session, as ObserveSession streams it: one row, whole or changed, read as the state
// it holds.
fun observeSessionState(core: CoreAPI): Flow<SessionState> =
    core
        .observeSession()
        .foldRows()
        .mapNotNull { rows -> rows.singleOrNull()?.state }

// SessionRoot is the root over a started core: it follows the session, and draws Sign In while the core has a server
// and no session, and the navigation stack otherwise, where the core has no server (a dev build) or a session. It draws
// nothing until the core has said which. The root never decides a session's end: the core's four ways end it, and each
// shows here as SignedOut, which also ends the stack's session, so no screen's model or subscription outlives it.
@Composable
fun SessionRoot(
    core: CoreAPI,
    stack: RouteStack,
    offer: SignInOffer,
    makeSignInModel: (CoreAPI) -> SignInViewModel,
) {
    val session by produceState<SessionState?>(null, core) { observeSessionState(core).collect { value = it } }
    when (session) {
        null -> {
            Unit
        }

        SessionState.SignedOut -> {
            LaunchedEffect(stack) { stack.endSession() }
            SignInScreen(remember(core) { makeSignInModel(core) }, offer)
        }

        SessionState.NoServer, is SessionState.SignedIn -> {
            RouteStackDisplay(core, stack)
        }
    }
}
