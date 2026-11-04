package computer.telephone.app

import android.util.Log // want "^PrintOrLog: import android.util.Log prints or logs: the app writes nothing"
import android.util.Log as Logcat // want "^PrintOrLog: import android.util.Log as Logcat prints"
import kotlin.io.println // want "^PrintOrLog: import kotlin.io.println prints"

// Printing and logging outside the feature modules, at each mark: the ban holds in every module, and a renamed Log is
// found at its import. A comment may still say println(token) or Log.d(tag, token).
class Session(
    private val token: String,
) {
    fun leak(
        printer: Printer,
        maybe: Printer?,
        failure: Exception,
    ) {
        println(token) // want "^PrintOrLog: println\(token\) prints"
        print(token) // want "^PrintOrLog: print\(token\) prints"
        kotlin.io.println(token) // want "^PrintOrLog: kotlin.io.println\(token\) prints"
        System.out.println(token) // want "^PrintOrLog: System.out.println\(token\) prints"
        System.err.print(token) // want "^PrintOrLog: System.err.print\(token\) prints"
        java.lang.System.out.write(token.toByteArray()) // want "^PrintOrLog: java.lang.System.out.write\(token"
        Log.d(TAG, token) // want "^PrintOrLog: Log.d\(TAG, token\) prints"
        android.util.Log.e(TAG, token, failure) // want "^PrintOrLog: android.util.Log.e\(TAG, token, failure\) "
        Logcat.i(TAG, token)
        failure.printStackTrace() // want "^PrintOrLog: printStackTrace\(\) prints"
        listOf(token).forEach(::println) // want "^PrintOrLog: ::println prints"
        listOf(token).forEach(System.out::println) // want "^PrintOrLog: System.out::println prints"
        listOf(token).forEach(Log::v) // want "^PrintOrLog: Log::v prints"
        listOf(token).forEach { Log.w(TAG, it) } // want "^PrintOrLog: Log.w\(TAG, it\) prints"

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
