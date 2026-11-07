package computer.telephone.app

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import computer.telephone.coreclient.CoreAPIClient
import computer.telephone.coreclient.CoreTransport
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

// TimelineHarnessActivity is the conversation over the fake timeline stream (tools/faketimeline), for the jank harness
// (android/benchmark). The stream is ObserveTimeline's updates as the core encodes them, each after its length as a
// varint, in the asset STREAM: the client splits and decodes them through the generated codec, as it decodes the
// bound core's, and the screen draws them through the same fold. The first update is the snapshot; each later one
// plays an interval after the one before, the interval in milliseconds the extra INTERVAL gives.
class TimelineHarnessActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val frames = assets.open(STREAM).use { delimited(it.readBytes()) }
        val interval = intent.getLongExtra(INTERVAL, DEFAULT_INTERVAL).milliseconds
        val core = CoreAPIClient(Replay(frames, interval))
        setContent {
            TelephoneTheme {
                val updates = remember { core.timelineRows(ObserveTimelineRequest(chatKey = STREAM)) }
                val rows by updates.collectAsState(initial = null)
                ConversationScreen(title = TITLE, rows = rows, onSend = {})
            }
        }
    }

    private companion object {
        const val STREAM = "timeline.pb"
        const val INTERVAL = "interval"
        const val DEFAULT_INTERVAL = 250L
        const val TITLE = "Timeline"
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
