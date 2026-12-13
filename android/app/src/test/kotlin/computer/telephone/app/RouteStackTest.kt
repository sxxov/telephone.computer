package computer.telephone.app

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import computer.telephone.core.client.Route
import org.junit.jupiter.api.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotEquals
import kotlin.test.assertTrue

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

    private class Probe : ViewModel()
}
