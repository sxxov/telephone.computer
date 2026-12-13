package computer.telephone.app

import computer.telephone.core.client.Route
import org.junit.jupiter.api.Test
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
}
