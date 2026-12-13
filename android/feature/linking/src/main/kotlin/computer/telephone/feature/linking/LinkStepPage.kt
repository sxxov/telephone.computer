package computer.telephone.feature.linking

import androidx.compose.runtime.Composable
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.res.stringResource
import computer.telephone.core.client.LinkDisplay
import computer.telephone.core.client.LinkField
import computer.telephone.core.client.LinkFieldType
import computer.telephone.core.client.LinkStep
import computer.telephone.core.client.LinkStepKind
import computer.telephone.design.system.FlowAction
import computer.telephone.design.system.FlowActions
import computer.telephone.design.system.FlowPage
import computer.telephone.design.system.FlowWords
import computer.telephone.design.system.PairingCode
import computer.telephone.design.system.ScreenPreviews
import computer.telephone.design.system.makeSecretClip
import kotlinx.coroutines.launch

// StepPage draws the step on screen: what a user-input step asks, with the wait after an answer, or what a
// display-and-wait step shows while the network waits on the person's phone.
@Composable
internal fun StepPage(
    state: LinkFlowState,
    row: LinkStep,
    asking: Boolean,
    actions: LinkFlowActions,
) {
    val network = state.network
    when (val kind = row.kind) {
        is LinkStepKind.UserInput -> {
            FlowPage(
                FlowWords(
                    stringResource(R.string.linking_title, network),
                    state.flow?.detail.orEmpty(),
                    note = if (asking) stringResource(R.string.linking_asking, network) else null,
                ),
                FlowActions(FlowAction(stringResource(R.string.linking_next), asking, actions.onSubmit)),
            ) {
                LinkFields(state, kind.fields, row.error, enabled = !asking, actions)
            }
        }

        is LinkStepKind.DisplayAndWait -> {
            WaitPage(network, kind, row.instructions, actions)
        }

        is LinkStepKind.Cookies -> {
            UnsupportedPage(network)
        }

        // The model ends the link on either, so the page never draws them as a step.
        is LinkStepKind.Complete, is LinkStepKind.Failed -> {
            Unit
        }
    }
}

@Composable
private fun WaitPage(
    network: String,
    wait: LinkStepKind.DisplayAndWait,
    instructions: String,
    actions: LinkFlowActions,
) {
    val clipboard = LocalClipboard.current
    val scope = rememberCoroutineScope()
    when (wait.display) {
        LinkDisplay.CODE, LinkDisplay.EMOJI -> {
            val copy =
                FlowAction(stringResource(R.string.linking_copy_code)) {
                    scope.launch { clipboard.setClipEntry(makeSecretClip(network, wait.data)) }
                }
            FlowPage(
                FlowWords(
                    stringResource(R.string.linking_code_title),
                    stringResource(R.string.linking_code_subtitle, network),
                    note = stringResource(R.string.linking_code_waiting, network),
                ),
                FlowActions(copy, FlowAction(stringResource(R.string.linking_new_code)) { actions.onRestart(true) }),
            ) {
                PairingCode(wait.data)
            }
        }

        LinkDisplay.NOTHING -> {
            FlowPage(
                FlowWords(
                    stringResource(R.string.linking_title, network),
                    instructions,
                    note = stringResource(R.string.linking_code_waiting, network),
                ),
                FlowActions(),
            )
        }

        LinkDisplay.QR -> {
            UnsupportedPage(network)
        }
    }
}

// A step no screen draws yet: the person can only go back, and keeps the network's own app.
@Composable
private fun UnsupportedPage(network: String) {
    FlowPage(
        FlowWords(
            stringResource(R.string.linking_title, network),
            stringResource(R.string.linking_unsupported, network),
            note = stringResource(R.string.linking_fallback, network),
        ),
        FlowActions(),
    )
}

// WhatsApp's first step, as its connector gives it: the phone number.
private val phoneStep =
    LinkStep(
        key = "fi.mau.whatsapp.login.phone#1",
        kind =
            LinkStepKind.UserInput(
                listOf(
                    LinkField(
                        id = "phone_number",
                        type = LinkFieldType.PHONE_NUMBER,
                        name = "Phone number",
                        detail = "Your WhatsApp phone number in international format",
                    ),
                ),
            ),
    )

// The pairing code step, with WhatsApp's code.
private val codeStep =
    LinkStep(
        key = "fi.mau.whatsapp.login.code#2",
        instructions = "Input the pairing code in the WhatsApp mobile app to log in",
        kind = LinkStepKind.DisplayAndWait(LinkDisplay.CODE, "K7Q2-9XMB"),
    )

// A QR step, which WhatsApp no longer lists and no screen draws.
private val qrStep =
    LinkStep(key = "fi.mau.whatsapp.login.qr#2", kind = LinkStepKind.DisplayAndWait(LinkDisplay.QR, "qr"))

@ScreenPreviews
@Composable
private fun LinkFlowScreenNumberPreview() = LinkFlowPreview(LinkStage.Step(phoneStep))

@ScreenPreviews
@Composable
private fun LinkFlowScreenNumberRefusedPreview() =
    LinkFlowPreview(LinkStage.Step(phoneStep.copy(error = "Invalid phone number")), mapOf("phone_number" to "12"))

@ScreenPreviews
@Composable
private fun LinkFlowScreenAskingPreview() =
    LinkFlowPreview(
        LinkStage.Asking(phoneStep),
        mapOf(
            "phone_number" to "12 345 6789",
        ),
    )

@ScreenPreviews
@Composable
private fun LinkFlowScreenCodePreview() = LinkFlowPreview(LinkStage.Step(codeStep))

@ScreenPreviews
@Composable
private fun LinkFlowScreenUnsupportedPreview() = LinkFlowPreview(LinkStage.Step(qrStep))
