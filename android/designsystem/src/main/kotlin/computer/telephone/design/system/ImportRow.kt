package computer.telephone.design.system

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import computer.telephone.core.client.SetupImport
import computer.telephone.core.client.SetupImportPhase
import computer.telephone.core.client.SetupStuckReason

// ImportRow is one linked account's chat import, as the core's setup row gives it: the network's name and logo, which
// the caller brings and which keeps a list avatar's size at every text size, the phase in words, the chats and
// messages so far, and a bar that moves while the import does. The bar has no end to measure against, so it never
// shows a share. A stuck import stops the bar and says why and what to do instead, in the amber of a status that
// waits. A change of its words is announced, as a live region's is.
@Composable
fun ImportRow(
    network: String,
    progress: SetupImport,
    modifier: Modifier = Modifier,
    logo: @Composable () -> Unit,
) {
    val colors = TelephoneTheme.colors
    val stuck = describeStuck(progress, network)
    val counts = describeCounts(progress)
    RaisedCard(modifier.fillMaxWidth().semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite }) {
        Column(Modifier.padding(Tokens.Space.x4), verticalArrangement = Arrangement.spacedBy(Tokens.Layout.item)) {
            Row(
                horizontalArrangement = Arrangement.spacedBy(Tokens.Layout.rowLeadingGap),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(Modifier.size(Tokens.Size.avatarList).clearAndSetSemantics {}) { logo() }
                Column(verticalArrangement = Arrangement.spacedBy(Tokens.Space.x0_5)) {
                    Text(network, style = Tokens.Typography.rowTitleStrong, color = colors.textPrimary)
                    Text(
                        stringResource(progress.phase.pickWordsID()),
                        style = Tokens.Typography.supporting,
                        color = colors.textSecondary,
                    )
                    counts?.let { Text(it, style = Tokens.Typography.supporting, color = colors.textSecondary) }
                }
            }
            if (progress.phase != SetupImportPhase.IMPORTED && stuck == null) {
                LinearProgressIndicator(
                    modifier = Modifier.fillMaxWidth().clearAndSetSemantics {},
                    color = colors.accentFill,
                    trackColor = colors.surfaceScreenInset,
                )
            }
            stuck?.let { (why, fix) ->
                Column(verticalArrangement = Arrangement.spacedBy(Tokens.Space.x1)) {
                    Text(why, style = Tokens.Typography.supportingStrong, color = colors.statusOffline)
                    Text(fix, style = Tokens.Typography.supporting, color = colors.textPrimary)
                }
            }
        }
    }
}

private fun SetupImportPhase.pickWordsID(): Int =
    when (this) {
        SetupImportPhase.WAITING -> R.string.ds_import_waiting
        SetupImportPhase.RECEIVING -> R.string.ds_import_receiving
        SetupImportPhase.IMPORTED -> R.string.ds_import_imported
    }

// The counts, once a chat has arrived: before that both are zero, which the phase already says.
@Composable
private fun describeCounts(progress: SetupImport): String? {
    if (progress.phase == SetupImportPhase.WAITING) return null
    return stringResource(
        R.string.ds_import_counts,
        pluralStringResource(R.plurals.ds_import_chats, progress.chats, formatCount(progress.chats)),
        pluralStringResource(R.plurals.ds_import_messages, progress.messages, formatCount(progress.messages)),
    )
}

// Why the import is stuck and what to do, or null while it is not.
@Composable
private fun describeStuck(
    progress: SetupImport,
    network: String,
): Pair<String, String>? {
    if (!progress.stuck) return null
    return when (progress.reason) {
        SetupStuckReason.PHONE_QUIET -> {
            stringResource(R.string.ds_import_quiet) to stringResource(R.string.ds_import_quiet_fix, network)
        }

        SetupStuckReason.NONE -> {
            null
        }
    }
}

@BoardPreviews
@Composable
private fun ImportRowPreview() {
    Board(Page.Screen) {
        Sample("Waiting for the phone") {
            SampleImportRow(SetupImport(phase = SetupImportPhase.WAITING, reason = SetupStuckReason.NONE))
        }
        Sample("Receiving, with counts") {
            SampleImportRow(
                SetupImport(
                    phase = SetupImportPhase.RECEIVING,
                    chats = 12,
                    messages = 340,
                    reason = SetupStuckReason.NONE,
                ),
            )
        }
        Sample("Stuck, with why and what to do") {
            SampleImportRow(
                SetupImport(
                    phase = SetupImportPhase.RECEIVING,
                    chats = 12,
                    messages = 340,
                    stuck = true,
                    reason = SetupStuckReason.PHONE_QUIET,
                ),
            )
        }
        Sample("Imported") {
            SampleImportRow(
                SetupImport(
                    phase = SetupImportPhase.IMPORTED,
                    chats = 12,
                    messages = 340,
                    reason = SetupStuckReason.NONE,
                ),
            )
        }
    }
}

// WhatsApp's row, with a stand-in for the logo its caller brings.
@Composable
private fun SampleImportRow(progress: SetupImport) {
    ImportRow("WhatsApp", progress, Modifier.padding(horizontal = Tokens.Layout.screenMarginList)) {
        Box(
            Modifier.size(Tokens.Size.avatarList).background(TelephoneTheme.colors.contentNetworkWhatsapp, CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            Icon(Symbols.chat, contentDescription = null, tint = TelephoneTheme.colors.textOnMedia)
        }
    }
}
