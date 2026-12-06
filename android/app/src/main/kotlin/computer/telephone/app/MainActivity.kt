package computer.telephone.app

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.res.stringResource
import computer.telephone.design.system.EmptyState
import computer.telephone.design.system.Symbols
import computer.telephone.design.system.TelephoneTheme

// MainActivity is the app's one activity: edge to edge, in the theme, drawing where the process's core is. While Start
// runs it draws nothing, so the window's background, the launch window's colour, stays; then the stack, opening on
// Chats.
class MainActivity : ComponentActivity() {
    private val stack: RouteStack by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val coreState = (application as TelephoneApplication).coreState
        setContent {
            TelephoneTheme {
                val state by coreState.collectAsState()
                when (val current = state) {
                    CoreState.Starting -> Unit
                    is CoreState.Started -> RouteStackDisplay(stack)
                    is CoreState.Failed -> StartFailure(current.reason)
                }
            }
        }
    }
}

// StartFailure is the one screen a failed Start shows. It offers no retry: the data directory is unusable, and only a
// fix outside the app helps.
@Composable
private fun StartFailure(reason: String) {
    EmptyState(Symbols.error, stringResource(R.string.start_failure_title), message = reason)
}
