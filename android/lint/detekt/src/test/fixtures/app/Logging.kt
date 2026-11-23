package computer.telephone.app

import android.util.EventLog // want "^PrintOrLog: import android.util.EventLog prints or logs: the app writes nothing to the device log$"
import android.util.Log // want "^PrintOrLog: import android.util.Log prints"
import android.util.Log as Logcat // want "^PrintOrLog: import android.util.Log as Logcat prints"
import android.util.LogPrinter // want "^PrintOrLog: import android.util.LogPrinter prints"
import java.lang.System as Platform // want "^PrintOrLog: import java.lang.System as Platform prints"
import java.lang.System.out // want "^PrintOrLog: import java.lang.System.out prints"
import java.lang.Thread as Worker // want "^PrintOrLog: import java.lang.Thread as Worker prints"
import java.lang.Thread.dumpStack // want "^PrintOrLog: import java.lang.Thread.dumpStack prints"
import java.util.logging.* // want "^PrintOrLog: import java.util.logging.\* prints"
import java.util.logging.Logger // want "^PrintOrLog: import java.util.logging.Logger prints"
import kotlin.io.println // want "^PrintOrLog: import kotlin.io.println prints"

// Printing and logging outside the feature modules, at each mark: the ban holds in every module. An import of a printer
// or a logger, and each use of one, are PrintOrLog's findings. A comment may still say println(token) or
// Log.d(tag, token).
class Session(
    private val token: String,
) {
    fun showLeak(
        printer: Printer,
        maybe: Printer?,
        failure: Exception,
        priority: Int,
    ) {
        println(token) // want "^PrintOrLog: println\(token\) prints or logs: the app writes nothing to the device log$"
        `println`(token) // want "^PrintOrLog: `println`\(token\) prints"
        print(token) // want "^PrintOrLog: print\(token\) prints"
        kotlin.io.println(token) // want "^PrintOrLog: kotlin.io.println\(token\) prints"
        System.out.println(token) // want "^PrintOrLog: System.out.println\(token\) prints"
        System.err.print(token) // want "^PrintOrLog: System.err.print\(token\) prints"
        java.lang.System.out.write(token.toByteArray()) // want "^PrintOrLog: java.lang.System.out.write\(token"
        val stream = System.out // want "^PrintOrLog: System.out prints"
        stream.println(token)
        val errors = java.lang.System.err // want "^PrintOrLog: java.lang.System.err prints"
        errors.println(token)
        System.`out`.println(token) // want "^PrintOrLog: System.`out`.println\(token\) prints"
        Log.d(TAG, token) // want "^PrintOrLog: Log.d\(TAG, token\) prints"
        android.util.Log.e(TAG, token, failure) // want "^PrintOrLog: android.util.Log.e\(TAG, token, failure\) "
        LogPrinter(priority, TAG).println(token) // want "^PrintOrLog: LogPrinter\(priority, TAG\).println\(token\) prints"
        val printers = listOf(LogPrinter(priority, TAG)) // want "^PrintOrLog: LogPrinter\(priority, TAG\) prints"
        android.util.LogPrinter(priority, TAG).println(token) // want "^PrintOrLog: android.util.LogPrinter\(priority, TAG\).println\(token\) prints"
        EventLog.writeEvent(priority, token) // want "^PrintOrLog: EventLog.writeEvent\(priority, token\) prints"
        android.util.EventLog.writeEvent(priority, token) // want "^PrintOrLog: android.util.EventLog.writeEvent\(priority, token\) prints"
        java.util.logging.Logger.getLogger(TAG).info(token) // want "^PrintOrLog: java.util.logging.Logger.getLogger\(TAG\).info\(token\) prints"
        failure.printStackTrace() // want "^PrintOrLog: printStackTrace\(\) prints"
        Thread.dumpStack() // want "^PrintOrLog: Thread.dumpStack\(\) prints"
        java.lang.Thread.dumpStack() // want "^PrintOrLog: java.lang.Thread.dumpStack\(\) prints"
        dumpStack() // want "^PrintOrLog: dumpStack\(\) prints"
        listOf(token).forEach(::println) // want "^PrintOrLog: ::println prints"
        listOf(token).forEach(System.out::println) // want "^PrintOrLog: System.out prints"
        listOf(token).forEach(Log::v) // want "^PrintOrLog: Log::v prints"
        listOf(token).forEach { Log.w(TAG, it) } // want "^PrintOrLog: Log.w\(TAG, it\) prints"
        listOf(token).forEach(printer::print)
        val dump: () -> Unit = Thread::dumpStack // want "^PrintOrLog: Thread::dumpStack prints"
        try {
            dump()
        } catch (caught: IllegalStateException) {
            caught.printStackTrace() // want "^PrintOrLog: printStackTrace\(\) prints"
        }

        // Found at their imports alone: a name too common to ban, and Log, System and Thread renamed.
        out.println(token)
        Logger.getLogger(TAG).info(token)
        Logcat.i(TAG, token)
        Platform.out.println(token)
        Worker.dumpStack()

        // Found at their typealiases alone, below.
        L.d(TAG, token)
        MaybeL.d(TAG, token)
        Sys.out.println(token)
        Streams.err.println(token)
        Jul.getLogger(TAG).info(token)

        // Found at their supertypes alone, below.
        Printing(priority, TAG).println(token)
        Lines(priority, TAG).println(token)
        Journal(TAG).info(token)

        // Allowed: a method named print or println on a value, and the words in a string.
        printer.print(token)
        maybe?.println()
        check("println(token), Log.d and System.out".isNotEmpty())
    }

    private companion object {
        const val TAG = "session"
    }
}

// Printer is any value with methods named print and println.
class Printer {
    fun print(text: String) = text

    fun println() = Unit // want "^VerbFirst: println does not begin with a verb"
}

// A sink's class renamed by a typealias, nullable or not, is found at the alias, as an import that renames one is. An
// alias of anything else is allowed.
typealias L = android.util.Log // want "^PrintOrLog: typealias L = android.util.Log prints"
typealias MaybeL = android.util.Log? // want "^PrintOrLog: typealias MaybeL = android.util.Log\? prints"
typealias Sys = java.lang.System // want "^PrintOrLog: typealias Sys = java.lang.System prints"
typealias Streams = System // want "^PrintOrLog: typealias Streams = System prints"
typealias Jul = java.util.logging.Logger // want "^PrintOrLog: typealias Jul = java.util.logging.Logger prints"
typealias Printers = List<Printer>

// A sink's class subclassed, written out or not, is found at its supertype. A subclass of Thread is allowed: its
// dumpStack() is found by name.
class Printing(priority: Int, tag: String) : android.util.LogPrinter(priority, tag) // want "^PrintOrLog: android.util.LogPrinter\(priority, tag\) prints"
class Lines(priority: Int, tag: String) : LogPrinter(priority, tag) // want "^PrintOrLog: LogPrinter\(priority, tag\) prints"
class Journal(name: String) : java.util.logging.Logger(name, null) // want "^PrintOrLog: java.util.logging.Logger\(name, null\) prints"
class Job : Thread()

// android.util's TimingLogger, which writes each split's label to logcat, made, written out or not, at each mark.
fun showTimings(token: String) {
    TimingLogger("tag", token).dumpToLog() // want "^PrintOrLog: TimingLogger\(\x22tag\x22, token\).dumpToLog\(\) prints"
    val timings = android.util.TimingLogger("tag", token) // want "^PrintOrLog: android.util.TimingLogger\(\x22tag\x22, token\) prints"
    val made = TimingLogger("tag", token) // want "^PrintOrLog: TimingLogger\(\x22tag\x22, token\) prints"
    made.addSplit(token)
}
