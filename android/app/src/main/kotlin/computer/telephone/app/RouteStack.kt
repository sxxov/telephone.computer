package computer.telephone.app

import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateListOf
import androidx.lifecycle.ViewModel
import androidx.navigation3.runtime.NavEntry
import androidx.navigation3.ui.NavDisplay
import computer.telephone.core.client.Route
import computer.telephone.feature.chats.ChatsScreen

// StackedRoute is a route on the stack with a number of its own. The number, never the route, keys the route's saved
// UI state, which the activity's saved state holds past the process, so no chat's key reaches it.
class StackedRoute(
    val route: Route,
    val number: Long,
)

// RouteStack is the navigation stack's path, Chats at its root. It lives as long as the activity's ViewModel, so a
// rotation keeps it and a new process opens on Chats (the feature's default until the owner rules); it is never saved.
// A screen pushes through a callback it is given and never holds the path.
class RouteStack : ViewModel() {
    private var count = 0L

    val routes = mutableStateListOf(StackedRoute(Route.Chats, count++))

    fun push(route: Route) {
        routes += StackedRoute(route, count++)
    }

    fun pop() {
        if (routes.size > 1) routes.removeAt(routes.lastIndex)
    }
}

// RouteStackDisplay draws the stack, each route by the one switch below, with the system's predictive back. Each
// feature adds its own route's case, and takes the started core from the root when its screen first reads it.
@Composable
fun RouteStackDisplay(stack: RouteStack) {
    NavDisplay(
        backStack = stack.routes,
        onBack = stack::pop,
        entryProvider = { stacked ->
            NavEntry(stacked, contentKey = stacked.number) {
                when (stacked.route) {
                    Route.Chats -> ChatsScreen()
                    is Route.Conversation -> Unit
                }
            }
        },
    )
}
