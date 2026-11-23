package computer.telephone.app

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import computer.telephone.coreclient.ChatCapabilities
import computer.telephone.coreclient.ChatHistory
import computer.telephone.coreclient.ChatKind
import computer.telephone.coreclient.ChatRow
import computer.telephone.coreclient.CoreAPIClient
import computer.telephone.coreclient.CoreTransport
import computer.telephone.coreclient.HistorySync
import computer.telephone.coreclient.ObserveTimelineRequest
import computer.telephone.coreclient.delimited
import computer.telephone.designsystem.TelephoneTheme
import computer.telephone.feature.conversation.ConversationScreen
import computer.telephone.feature.conversation.timelineRows
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow
import kotlin.time.Duration
import kotlin.time.Duration.Companion.milliseconds

// TimelineHarnessActivity is the conversation over the fake timeline stream (mise.toml's FAKE_TIMELINE), for the jank
// harness (android/benchmark), and the benchmark build's launcher. The stream is ObserveTimeline's updates as the core
// encodes them, length-delimited, in the asset BuildConfig.TIMELINE_ASSET: the client splits and decodes them through
// the generated codec, as it decodes the bound core's, and the screen draws them through the same fold. The first
// update is the snapshot; each later one plays INTERVAL after the one before. The activity is single-top, so the
// benchmark's next start of it arrives as a new intent, which opens the reply sheet if it is closed and closes it if
// it is open, as suggestions will move it.
class TimelineHarnessActivity : ComponentActivity() {
    private var sheetOpen by mutableStateOf(false)

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val frames = assets.open(BuildConfig.TIMELINE_ASSET).use { delimited(it.readBytes()) }
        val core = CoreAPIClient(Replay(frames, INTERVAL))
        setContent {
            TelephoneTheme {
                val updates = remember { core.timelineRows(ObserveTimelineRequest()) }
                val rows by updates.collectAsState(initial = null)
                ConversationScreen(chat = CHAT, rows = rows, sheetOpen = sheetOpen, onSend = {})
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        sheetOpen = !sheetOpen
    }

    private companion object {
        val CHAT =
            ChatRow(
                title = "Timeline",
                kind = ChatKind.GROUP,
                capabilities = ChatCapabilities(),
                history = ChatHistory(sync = HistorySync.DEFAULT),
            )

        // The stream's updates after its snapshot play out within one iteration of the benchmark's gestures.
        val INTERVAL = 40.milliseconds
    }
}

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
