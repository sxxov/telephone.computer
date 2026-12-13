package computer.telephone.feature.linking

import androidx.compose.runtime.Composable
import androidx.compose.ui.res.stringResource
import computer.telephone.design.system.FlowAction
import computer.telephone.design.system.FlowActions
import computer.telephone.design.system.FlowPage
import computer.telephone.design.system.FlowWords
import computer.telephone.design.system.ScreenPreviews

// EndPage draws how the link ended: Complete, whose "Open my chats" calls onDone, or every other end with why, the
// network's own app named as the way on, and Start again.
@Composable
internal fun EndPage(
    network: String,
    ending: LinkEnding,
    actions: LinkFlowActions,
) {
    when (ending) {
        LinkEnding.Complete -> {
            FlowPage(
                FlowWords(
                    stringResource(R.string.linking_complete_title, network),
                    stringResource(R.string.linking_complete_subtitle),
                ),
                FlowActions(FlowAction(stringResource(R.string.linking_open_chats), onClick = actions.onDone)),
            )
        }

        is LinkEnding.Failed -> {
            FailedPage(network, ending.message, actions)
        }

        LinkEnding.Stopped -> {
            FailedPage(network, stringResource(R.string.linking_stopped), actions)
        }

        LinkEnding.Unreachable -> {
            FailedPage(network, stringResource(R.string.linking_unreachable), actions)
        }
    }
}

@Composable
private fun FailedPage(
    network: String,
    message: String,
    actions: LinkFlowActions,
) {
    FlowPage(
        FlowWords(
            stringResource(R.string.linking_failed_title, network),
            message,
            note = stringResource(R.string.linking_fallback, network),
        ),
        FlowActions(FlowAction(stringResource(R.string.linking_start_again)) { actions.onRestart(false) }),
    )
}

@ScreenPreviews
@Composable
private fun LinkFlowScreenFailedPreview() =
    LinkFlowPreview(LinkStage.Ended(LinkEnding.Failed("Entering code or scanning QR timed out. Please try again.")))

@ScreenPreviews
@Composable
private fun LinkFlowScreenCompletePreview() = LinkFlowPreview(LinkStage.Ended(LinkEnding.Complete))
