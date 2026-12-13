package computer.telephone.app

import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateListOf
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.lifecycle.viewmodel.navigation3.rememberViewModelStoreNavEntryDecorator
import androidx.navigation3.runtime.NavEntry
import androidx.navigation3.runtime.rememberSaveableStateHolderNavEntryDecorator
import androidx.navigation3.ui.NavDisplay
import computer.telephone.core.client.CoreAPI
import computer.telephone.core.client.Route
import computer.telephone.feature.chats.ChatsScreen
import computer.telephone.feature.chats.ChatsViewModel
import computer.telephone.feature.conversation.ConversationScreen
import computer.telephone.feature.conversation.ConversationViewModel
import java.util.UUID

// StackedRoute is a route on the stack with a key of its own. The key, never the route, keys the route's saved UI
// state, which the activity's saved state holds past the process, so no chat's key reaches it. The activity restores
// that state into a new process, whose stack starts again at Chats, so a key is random and never one an earlier
// process gave: a count from 0 would hand a new chat the saved state of the earlier process's chat at that place.
class StackedRoute(
    val route: Route,
) {
    val key: String = UUID.randomUUID().toString()
}

// RouteStack is the navigation stack's path, Chats at its root. It lives as long as the activity's ViewModel, so a
// rotation keeps it and a new process opens on Chats; it is never saved. A screen pushes through a callback it is
// given and never holds the path.
class RouteStack : ViewModel() {
    val routes = mutableStateListOf(StackedRoute(Route.Chats))

    fun push(route: Route) {
        routes += StackedRoute(route)
    }

    fun pop() {
        if (routes.size > 1) routes.removeAt(routes.lastIndex)
    }
}

// RouteStackDisplay draws the stack, each route by the one switch below, with the system's predictive back. Each
// entry keeps its own ViewModel store, so a screen's model, and the core's subscriptions it holds, end when its entry
// leaves the stack. Each feature adds its own route's case, and its model takes the started core from the root.
@Composable
fun RouteStackDisplay(
    core: CoreAPI,
    stack: RouteStack,
) {
    NavDisplay(
        backStack = stack.routes,
        onBack = stack::pop,
        entryDecorators =
            listOf(rememberSaveableStateHolderNavEntryDecorator(), rememberViewModelStoreNavEntryDecorator()),
        entryProvider = { stacked ->
            NavEntry(stacked, contentKey = stacked.key) {
                when (val route = stacked.route) {
                    Route.Chats -> {
                        ChatsScreen(
                            viewModel { ChatsViewModel(core) },
                            onOpen = { chatKey -> stack.push(Route.Conversation(chatKey)) },
                        )
                    }

                    is Route.Conversation -> {
                        ConversationScreen(viewModel { ConversationViewModel(core, route.chatKey) })
                    }
                }
            }
        },
    )
}
