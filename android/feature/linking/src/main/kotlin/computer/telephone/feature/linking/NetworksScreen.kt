package computer.telephone.feature.linking

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import computer.telephone.core.client.LinkFlow
import computer.telephone.design.system.FlowAction
import computer.telephone.design.system.FlowActions
import computer.telephone.design.system.FlowPage
import computer.telephone.design.system.FlowWords
import computer.telephone.design.system.RaisedCard
import computer.telephone.design.system.ScreenPreviews
import computer.telephone.design.system.TelephoneTheme
import computer.telephone.design.system.Tokens

// NetworksScreen is linking's first screen (Route.Link): one row per network the build can link, each showing its first
// flow's detail, which hands the flow's key to onOpen. It is the same for every network, since its rows are the
// connectors' own words.
@Composable
fun NetworksScreen(
    model: NetworksViewModel,
    onOpen: (flowKey: String) -> Unit,
) {
    val state by model.state.collectAsState()
    NetworksScreen(state, onOpen, model::load)
}

@Composable
fun NetworksScreen(
    state: NetworksState,
    onOpen: (flowKey: String) -> Unit,
    onTryAgain: () -> Unit,
) {
    val tryAgain = FlowAction(stringResource(R.string.linking_try_again), onClick = onTryAgain)
    FlowPage(
        FlowWords(
            stringResource(R.string.linking_networks_title),
            stringResource(R.string.linking_networks_subtitle),
            note = stringResource(R.string.linking_stay_on_phone),
        ),
        FlowActions(primary = tryAgain.takeIf { state.failed }),
    ) {
        val networks = state.networks
        // Until LinkFlows answers, which the core does from memory at once, the slot stays empty rather than flashing
        // a spinner.
        when {
            networks != null -> {
                Column(verticalArrangement = Arrangement.spacedBy(Tokens.Layout.item)) {
                    for (flow in networks) NetworkRow(flow) { onOpen(flow.key) }
                }
            }

            state.failed -> {
                Text(
                    stringResource(R.string.linking_networks_failed),
                    style = Tokens.Typography.body,
                    color = TelephoneTheme.colors.statusFailure,
                    modifier = Modifier.fillMaxWidth(),
                )
            }
        }
    }
}

// One network's row: its name and what its flow asks of the person, in its connector's words.
@Composable
private fun NetworkRow(
    flow: LinkFlow,
    onOpen: () -> Unit,
) {
    val colors = TelephoneTheme.colors
    RaisedCard(Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = onOpen)) {
        Column(
            Modifier.fillMaxWidth().padding(Tokens.Space.x4),
            verticalArrangement = Arrangement.spacedBy(Tokens.Space.x1),
        ) {
            Text(flow.networkName, style = Tokens.Typography.rowTitleStrong, color = colors.textPrimary)
            Text(flow.detail, style = Tokens.Typography.supporting, color = colors.textSecondary)
        }
    }
}

// WhatsApp's flow as the build lists it: the pairing-code flow, in the owner's words.
internal val whatsAppFlow =
    LinkFlow(
        key = "whatsapp/phone",
        networkName = "WhatsApp",
        name = "Pairing code",
        detail = "We only use your number to get your link code from WhatsApp. We never message your contacts.",
    )

@ScreenPreviews
@Composable
private fun NetworksScreenLoadingPreview() {
    TelephoneTheme { NetworksScreen(NetworksState(), onOpen = {}, onTryAgain = {}) }
}

@ScreenPreviews
@Composable
private fun NetworksScreenWhatsAppPreview() {
    TelephoneTheme { NetworksScreen(NetworksState(networks = listOf(whatsAppFlow)), onOpen = {}, onTryAgain = {}) }
}

@ScreenPreviews
@Composable
private fun NetworksScreenFailedPreview() {
    TelephoneTheme { NetworksScreen(NetworksState(failed = true), onOpen = {}, onTryAgain = {}) }
}
