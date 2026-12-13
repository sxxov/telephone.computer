package computer.telephone.app

import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateListOf
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.ViewModelStoreOwner
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.lifecycle.viewmodel.navigation3.rememberViewModelStoreNavEntryDecorator
import androidx.navigation3.runtime.NavEntry
import androidx.navigation3.runtime.rememberSaveableStateHolderNavEntryDecorator
import androidx.navigation3.ui.NavDisplay
import computer.telephone.core.client.CoreAPI
import computer.telephone.core.client.Route
import computer.telephone.core.client.SessionState
import computer.telephone.feature.chats.ChatsScreen
import computer.telephone.feature.chats.ChatsViewModel
import computer.telephone.feature.conversation.ConversationScreen
import computer.telephone.feature.conversation.ConversationViewModel
import computer.telephone.feature.linking.LinkFlowScreen
import computer.telephone.feature.linking.LinkFlowViewModel
import computer.telephone.feature.linking.NetworksScreen
import computer.telephone.feature.linking.NetworksViewModel
import kotlinx.coroutines.launch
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

// RouteStack is the navigation stack's path, Chats at its root, and the store its screens' models live in for one
// session. It lives as long as the activity's ViewModel, so a rotation keeps both and a new process opens on Chats; it
// is never saved. A screen pushes through a callback it is given and never holds the path. When the session ends, its
// models end with it, and the core's subscriptions they hold (RFC 6.3), and the next session opens on Chats, as iOS's
// stack does. It follows the session in its own scope, not the window's composition, which pauses in the background,
// so a session the core ends there ends the models at once.
class RouteStack :
    ViewModel(),
    ViewModelStoreOwner {
    override val viewModelStore = ViewModelStore()

    private var followed: CoreAPI? = null

    val routes = mutableStateListOf(StackedRoute(Route.Chats))

    fun push(route: Route) {
        routes += StackedRoute(route)
    }

    fun pop() {
        if (routes.size > 1) routes.removeAt(routes.lastIndex)
    }

    // returnToChats pops every route above Chats, as a finished link does.
    fun returnToChats() {
        while (routes.size > 1) routes.removeAt(routes.lastIndex)
    }

    // follow ends the stack's session at each SignedOut the started core streams, for as long as the stack lives. A
    // second call over the same core changes nothing.
    fun follow(core: CoreAPI) {
        if (followed === core) return
        followed = core
        viewModelScope.launch {
            observeSessionState(core).collect { if (it == SessionState.SignedOut) endSession() }
        }
    }

    // endSession clears every screen's model and leaves Chats alone on the stack, under a key no earlier entry had.
    fun endSession() {
        viewModelStore.clear()
        routes.clear()
        routes += StackedRoute(Route.Chats)
    }

    override fun onCleared() = viewModelStore.clear()
}

// RouteStackDisplay draws the stack, each route by the one switch below, with the system's predictive back. Each
// entry keeps its own ViewModel store inside the stack's session store, so a screen's model, and the core's
// subscriptions it holds, end when its entry leaves the stack or the session ends. Each feature adds its own route's
// case, and its model takes the started core from the root.
@Composable
fun RouteStackDisplay(
    core: CoreAPI,
    stack: RouteStack,
) {
    NavDisplay(
        backStack = stack.routes,
        onBack = stack::pop,
        entryDecorators =
            listOf(
                rememberSaveableStateHolderNavEntryDecorator(),
                rememberViewModelStoreNavEntryDecorator(viewModelStoreOwner = stack),
            ),
        entryProvider = { stacked ->
            NavEntry(stacked, contentKey = stacked.key) {
                when (val route = stacked.route) {
                    Route.Chats -> {
                        ChatsScreen(
                            viewModel { ChatsViewModel(core) },
                            onOpen = { chatKey -> stack.push(Route.Conversation(chatKey)) },
                            onLink = { stack.push(Route.Link) },
                        )
                    }

                    is Route.Conversation -> {
                        ConversationScreen(viewModel { ConversationViewModel(core, route.chatKey) })
                    }

                    Route.Link -> {
                        NetworksScreen(
                            viewModel { NetworksViewModel(core) },
                            onOpen = { flowKey -> stack.push(Route.LinkFlow(flowKey)) },
                        )
                    }

                    is Route.LinkFlow -> {
                        LinkFlowScreen(
                            viewModel { LinkFlowViewModel(core, route.flowKey, stack.viewModelScope) },
                            onDone = stack::returnToChats,
                        )
                    }
                }
            }
        },
    )
}
