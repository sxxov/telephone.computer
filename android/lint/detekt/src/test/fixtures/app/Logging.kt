package computer.telephone.app

import android.util.EventLog // want "^ForbiddenImport: The import `android.util.EventLog` has been forbidden: the app prints and logs nothing, so no secret or raw content reaches the device log$"
import android.util.Log // want "^ForbiddenImport: The import `android.util.Log` has been forbidden: the app prints"
import android.util.Log as Logcat // want "^ForbiddenImport: The import `android.util.Log` has been forbidden: the app prints"
import android.util.LogPrinter // want "^ForbiddenImport: The import `android.util.LogPrinter` has been forbidden: the app prints"
import java.lang.System.out // want "^ForbiddenImport: The import `java.lang.System.out` has been forbidden: the app prints"
import java.lang.Thread.dumpStack // want "^ForbiddenImport: The import `java.lang.Thread.dumpStack` has been forbidden: the app prints"
import java.util.logging.* // want "^ForbiddenImport: The import `java.util.logging` has been forbidden: the app prints"
import java.util.logging.Logger // want "^ForbiddenImport: The import `java.util.logging.Logger` has been forbidden: the app prints"
import kotlin.io.println // want "^ForbiddenImport: The import `kotlin.io.println` has been forbidden: the app prints"

// Printing and logging outside the feature modules, at each mark: the ban holds in every module. An import of a printer
// or a logger is ForbiddenImport's finding, and a use of one PrintOrLog's. A comment may still say println(token) or
// Log.d(tag, token).
class Session(
    private val token: String,
) {
    fun leak(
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
        val trace: () -> Unit = Thread::dumpStack // want "^PrintOrLog: Thread::dumpStack prints"
        try {
            trace()
        } catch (caught: IllegalStateException) {
            caught.printStackTrace() // want "^PrintOrLog: printStackTrace\(\) prints"
        }

        // Found at their imports alone: a name too common to ban, and Log renamed.
        out.println(token)
        Logger.getLogger(TAG).info(token)
        Logcat.i(TAG, token)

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

    fun println() = Unit
}
