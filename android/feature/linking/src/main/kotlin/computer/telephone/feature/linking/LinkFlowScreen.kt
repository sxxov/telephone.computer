package computer.telephone.feature.linking

import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.res.stringResource
import computer.telephone.core.client.LinkField
import computer.telephone.design.system.FlowAction
import computer.telephone.design.system.FlowActions
import computer.telephone.design.system.FlowPage
import computer.telephone.design.system.FlowWords
import computer.telephone.design.system.ScreenPreviews
import computer.telephone.design.system.TelephoneTheme

// LinkFlowScreen is one link in progress (Route.LinkFlow): each of the core's link steps drawn once for every network
// on a flow page. The page shows what the step asks, the wait after an answer ("Asking WhatsApp for a code", within
// the connector's own minute), the code to type with Copy and "Get a new code", and the end: Complete, whose "Open my
// chats" calls onDone, or Failed, with the network's message, its own app named as the way on, and Start again. Every
// wait has Back, which leaves the stack and so cancels the link.
@Composable
fun LinkFlowScreen(
    model: LinkFlowViewModel,
    onDone: () -> Unit,
) {
    val state by model.state.collectAsState()
    LinkFlowScreen(
        state,
        LinkFlowActions(
            onType = model::setValue,
            onDialCode = model::setDialCode,
            onSubmit = model::submit,
            onRestart = model::restart,
            onDone = onDone,
        ),
    )
}

// LinkFlowActions is what the person can do on a link's pages, each handed to its model or its caller.
class LinkFlowActions(
    val onType: (LinkField, String) -> Unit = { _, _ -> },
    val onDialCode: (LinkField, String) -> Unit = { _, _ -> },
    val onSubmit: () -> Unit = {},
    val onRestart: (submit: Boolean) -> Unit = {},
    val onDone: () -> Unit = {},
)

@Composable
fun LinkFlowScreen(
    state: LinkFlowState,
    actions: LinkFlowActions,
) {
    val network = state.network
    val detail = state.flow?.detail.orEmpty()
    when (val stage = state.stage) {
        LinkStage.Starting -> {
            FlowPage(
                FlowWords(stringResource(R.string.linking_title, network), detail),
                FlowActions(FlowAction(stringResource(R.string.linking_next), waiting = true) {}),
            )
        }

        is LinkStage.Step -> {
            StepPage(state, stage.row, asking = false, actions)
        }

        is LinkStage.Asking -> {
            StepPage(state, stage.row, asking = true, actions)
        }

        is LinkStage.Ended -> {
            EndPage(network, stage.ending, actions)
        }
    }
}

// The screen at a stage of WhatsApp's link, with what was typed, doing nothing on a tap.
@Composable
internal fun LinkFlowPreview(
    stage: LinkStage,
    typed: Map<String, String> = emptyMap(),
) = TelephoneTheme { LinkFlowScreen(LinkFlowState(stage, whatsAppFlow, typed), LinkFlowActions()) }

@ScreenPreviews
@Composable
private fun LinkFlowScreenStartingPreview() = LinkFlowPreview(LinkStage.Starting)
