package computer.telephone.app

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import computer.telephone.core.client.FakeCoreAPI
import computer.telephone.core.client.Observed
import computer.telephone.core.client.Route
import computer.telephone.core.client.RowChange
import computer.telephone.core.client.SessionRow
import computer.telephone.core.client.SessionState
import computer.telephone.core.client.SignInProvider
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.jupiter.api.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotEquals
import kotlin.test.assertTrue

@OptIn(ExperimentalCoroutinesApi::class)
class RouteStackTest {
    // The activity's saved state outlives the process and keeps each entry's saved UI state by its key, so a stack in
    // a new process must never give a key the last one gave: Family's composer would restore Aisyah's words.
    @Test
    fun aRouteInANewProcessNeverTakesAKeyAnEarlierOneGave() {
        val earlier = RouteStack().apply { push(Route.Conversation("aisyah")) }
        val later = RouteStack().apply { push(Route.Conversation("family")) }

        val earlierKeys = earlier.routes.map { it.key }
        val laterKeys = later.routes.map { it.key }

        assertTrue(earlierKeys.none { it in laterKeys }, "$earlierKeys and $laterKeys share a key")
        assertNotEquals(laterKeys.first(), laterKeys.last())
    }

    @Test
    fun theSessionsEndClearsItsScreensModelsAndOpensOnChats() {
        val stack = RouteStack()
        stack.push(Route.Conversation("family"))
        val model = ViewModelProvider.create(stack, viewModelFactory { initializer { Probe() } })[Probe::class.java]
        var cleared = false
        model.addCloseable { cleared = true }
        val root = stack.routes.first().key

        stack.endSession()

        assertTrue(cleared, "a screen's model outlived the session")
        assertEquals(listOf<Route>(Route.Chats), stack.routes.map { it.route })
        assertNotEquals(root, stack.routes.single().key)
    }

    // The core ends a session in any of its four ways, and the stack ends its own with it, its screens' models with it,
    // whatever the window draws.
    @Test
    fun aSessionTheCoreEndsEndsTheStacksSession() =
        runTest {
            Dispatchers.setMain(UnconfinedTestDispatcher(testScheduler))
            try {
                val signedIn = CompletableDeferred<Unit>()
                val ended = CompletableDeferred<Unit>()
                val core = FakeCoreAPI()
                core.onObserveSession = {
                    flow {
                        emit(
                            Observed.Snapshot(
                                listOf(
                                    SessionRow(key = "session", state = SessionState.SignedIn(SignInProvider.GOOGLE)),
                                ),
                            ),
                        )
                        signedIn.complete(Unit)
                        ended.await()
                        emit(
                            Observed.Changes(
                                listOf(SessionRow(key = "session", state = SessionState.SignedOut)),
                                listOf(RowChange.Update(row = 0)),
                            ),
                        )
                    }
                }
                val stack = RouteStack()
                stack.follow(core)
                signedIn.await()
                stack.push(Route.Conversation("family"))
                val model =
                    ViewModelProvider.create(
                        stack,
                        viewModelFactory { initializer { Probe() } },
                    )[Probe::class.java]
                var cleared = false
                model.addCloseable { cleared = true }

                ended.complete(Unit)

                assertTrue(cleared, "a screen's model outlived the session the core ended")
                assertEquals(listOf<Route>(Route.Chats), stack.routes.map { it.route })
            } finally {
                Dispatchers.resetMain()
            }
        }

    private class Probe : ViewModel()
}
