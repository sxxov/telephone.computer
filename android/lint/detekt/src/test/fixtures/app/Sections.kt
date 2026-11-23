package computer.telephone.app

import android.os.Trace // want "^PrintOrLog: import android.os.Trace prints or logs: the app writes nothing to the device log$"
import androidx.compose.ui.util.trace // want "^PrintOrLog: import androidx.compose.ui.util.trace prints"
import androidx.compose.ui.util.trace as section // want "^PrintOrLog: import androidx.compose.ui.util.trace as section prints"
import androidx.tracing.Trace as Tracing // want "^PrintOrLog: import androidx.tracing.Trace as Tracing prints"
import androidx.tracing.traceAsync // want "^PrintOrLog: import androidx.tracing.traceAsync prints"

// A trace section, named by the text it is given, at each mark: a trace is read off the device, as its log is. A
// comment may still say Trace.beginSection(token).
class Sections(
    private val token: String,
) {
    suspend fun showLeak(recorder: Recorder) {
        Trace.beginSection("session $token") // want "^PrintOrLog: Trace.beginSection\(\x22session \$token\x22\) prints"
        Trace.endSection() // want "^PrintOrLog: Trace.endSection\(\) prints"
        android.os.Trace.beginAsyncSection(token, 0) // want "^PrintOrLog: android.os.Trace.beginAsyncSection\(token, 0\) prints"
        androidx.tracing.Trace.beginSection(token) // want "^PrintOrLog: androidx.tracing.Trace.beginSection\(token\) prints"
        trace(token) { token.length } // want "^PrintOrLog: trace\(token\) \{ token.length \} prints"
        listOf(token).forEach(Trace::beginSection) // want "^PrintOrLog: Trace::beginSection prints"
        listOf(token).forEach(::trace) // want "^PrintOrLog: ::trace prints"
        androidx.compose.ui.util.trace(token) { token.length } // want "^PrintOrLog: androidx.compose.ui.util.trace\(token\) \{ token.length \} prints"

        // Found at their imports alone.
        Tracing.beginSection(token)
        traceAsync(token, 0) { token.length }
        section(token) { token.length }

        // Allowed: a method named trace on a value.
        recorder.trace(token)
    }
}

// Recorder is any value with a method named trace.
class Recorder {
    fun trace(text: String) = text // want "^VerbFirst: trace does not begin with a verb"
}
