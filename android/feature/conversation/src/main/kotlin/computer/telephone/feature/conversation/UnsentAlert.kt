package computer.telephone.feature.conversation

import androidx.compose.runtime.Composable
import androidx.compose.ui.res.stringResource
import computer.telephone.core.client.SendRefusal
import computer.telephone.design.system.Alert
import computer.telephone.design.system.AlertAction

// UnsentAlert says why the last send wrote nothing, over the composer that kept its words, until the person
// dismisses it.
@Composable
fun UnsentAlert(
    unsent: Unsent?,
    onDismiss: () -> Unit,
) {
    if (unsent == null) return
    Alert(
        stringResource(R.string.conversation_unsent_title),
        explainUnsent(unsent),
        confirm = AlertAction(stringResource(R.string.conversation_unsent_ok), onClick = onDismiss),
    )
}

// What the alert says to the person whose words stayed in the composer.
@Composable
private fun explainUnsent(unsent: Unsent): String =
    stringResource(
        when (unsent) {
            is Unsent.Refused -> {
                when (unsent.reason) {
                    SendRefusal.CHAT_READ_ONLY -> R.string.conversation_unsent_read_only
                    SendRefusal.TOO_LONG -> R.string.conversation_unsent_too_long
                    SendRefusal.TOO_LARGE -> R.string.conversation_unsent_too_large
                    SendRefusal.KIND_NOT_ALLOWED -> R.string.conversation_unsent_kind_not_allowed
                }
            }

            Unsent.Failed -> {
                R.string.conversation_unsent_failed
            }
        },
    )
