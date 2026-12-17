package computer.telephone.app

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import computer.telephone.core.client.ChatCapabilities
import computer.telephone.core.client.ChatHistory
import computer.telephone.core.client.ChatKind
import computer.telephone.core.client.ChatRow
import computer.telephone.core.client.CoreAPIClient
import computer.telephone.core.client.CoreTransport
import computer.telephone.core.client.HistorySync
import computer.telephone.core.client.ObserveTimelineRequest
import computer.telephone.core.client.TimelineRow
import computer.telephone.core.client.delimited
import computer.telephone.design.system.ContentSwitch
import computer.telephone.design.system.ReplyActions
import computer.telephone.design.system.ReplyChoices
import computer.telephone.design.system.ReplySheet
import computer.telephone.design.system.TelephoneTheme
import computer.telephone.feature.conversation.ConversationActions
import computer.telephone.feature.conversation.ConversationScreen
import computer.telephone.feature.conversation.ConversationState
import computer.telephone.feature.conversation.observeTimelineRows
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import kotlin.time.Duration
import kotlin.time.Duration.Companion.milliseconds

// TimelineHarnessActivity is the conversation over the fake timeline stream (mise.toml's FAKE_TIMELINE), for the jank
// harness (android/benchmark), and the benchmark build's launcher. The stream is ObserveTimeline's updates as the core
// encodes them, length-delimited, in the asset BuildConfig.TIMELINE_ASSET: the client splits and decodes them through
// the generated codec, as it decodes the bound core's, and the screen draws them through the same fold. The first
// update is the snapshot; each later one plays INTERVAL after the one before. The activity is single-top, so the
// benchmark's next start of it arrives as a new intent, which opens the reply sheet if it is closed and closes it if
// it is open. The toggle and the message it answers, the newest from someone else, are the harness's alone, given to
// the screen's reply slot: the product screen opens the sheet from its model, on a tap on a row's suggestions.
class TimelineHarnessActivity : ComponentActivity() {
    private var sheetOpen by mutableStateOf(false)

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val frames = assets.open(BuildConfig.TIMELINE_ASSET).use { delimited(it.readBytes()) }
        val core = CoreAPIClient(Replay(frames, INTERVAL))
        setContent {
            TelephoneTheme {
                val updates = remember { core.observeTimelineRows(ObserveTimelineRequest()) }
                val rows by updates.collectAsState(initial = null)
                val composer = rememberTextFieldState()
                val target = remember(sheetOpen) { if (sheetOpen) rows?.lastOrNull { !it.fromMe } else null }
                ConversationScreen(ConversationState(CHAT, rows), composer, ConversationActions()) {
                    ContentSwitch(target) { message -> if (message != null) Sheet(message, composer) }
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        sheetOpen = !sheetOpen
    }

    private companion object {
        // A group the account may post in, so the composer the benchmark types into is drawn.
        val CHAT =
            ChatRow(
                title = "Timeline",
                kind = ChatKind.GROUP,
                capabilities = ChatCapabilities(send = true),
                history = ChatHistory(sync = HistorySync.DEFAULT),
            )

        // The stream's updates after its snapshot play out within one iteration of the benchmark's gestures.
        val INTERVAL = 40.milliseconds
    }
}

// Sheet is the reply sheet over the composer, answering message with the options its row carries, which are still
// arriving until they are ready; an option fills the composer.
@Composable
private fun Sheet(
    message: TimelineRow,
    composer: TextFieldState,
) {
    val options = (message.suggestions as? TimelineRow.Suggestions.Ready)?.options
    ReplySheet(
        message = message,
        time = TIME.format(message.sentAt),
        choices = ReplyChoices(options, rememberTextFieldState()),
        actions = ReplyActions(onInsert = { composer.setTextAndPlaceCursorAtEnd(it) }),
        modifier = Modifier.fillMaxWidth(),
    )
}

// The sheet's time of its message, in the device's zone.
private val TIME = DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT).withZone(ZoneId.systemDefault())

// Replay answers every subscription with the recorded updates, then holds the stream open, as the core does.
private class Replay(
    private val frames: List<ByteArray>,
    private val interval: Duration,
) : CoreTransport {
    override suspend fun call(
        method: String,
        request: ByteArray,
    ): ByteArray = throw UnsupportedOperationException("the harness replays observed queries alone")

    override fun subscribe(
        method: String,
        request: ByteArray,
    ): Flow<ByteArray> =
        flow {
            frames.forEachIndexed { index, frame ->
                if (index > 0) delay(interval)
                emit(frame)
            }
            awaitCancellation()
        }
}
