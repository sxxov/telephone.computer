package computer.telephone.app

import java.lang.IllegalStateException as Failure // want "^CrashMessage: import java.lang.IllegalStateException as Failure may put a value in a crash's message, which is fixed text, so no field reaches a crash report$"
import java.io.IOException as ReadException
import java.util.Objects
import kotlin.error as fail // want "^CrashMessage: import kotlin.error as fail may put"

// A crash's message made of a value, outside the feature modules, at each mark: the rule holds in every module. A
// comment may still say error("session $token").
class Crashes(
    private val token: String,
) {
    fun crash(
        flag: Boolean,
        value: String?,
        reporter: Reporter,
    ) {
        error("session $token") // want "^CrashMessage: \x22session \$token\x22 may put a value in a crash's message"
        error(token) // want "^CrashMessage: token may put"
        error("session " + token) // want "^CrashMessage: \x22session \x22 \+ token may put"
        kotlin.error("${token.length}") // want "^CrashMessage: \x22\$\{token.length\}\x22 may put"
        TODO("session $token") // want "^CrashMessage: \x22session \$token\x22 may put"
        check(flag) { "session $token" } // want "^CrashMessage: \{ \x22session \$token\x22 \} may put"
        check(flag, { token }) // want "^CrashMessage: \{ token \} may put"
        check(flag, lazyMessage = { "session $token" }) // want "^CrashMessage: lazyMessage = \{ \x22session \$token\x22 \} may put"
        require(flag) { token } // want "^CrashMessage: \{ token \} may put"
        kotlin.require(flag) { "session $token" } // want "^CrashMessage: \{ \x22session \$token\x22 \} may put"
        checkNotNull(value) { "session $token" } // want "^CrashMessage: \{ \x22session \$token\x22 \} may put"
        requireNotNull(value) { "session $token" } // want "^CrashMessage: \{ \x22session \$token\x22 \} may put"
        assert(flag) { "session $token" } // want "^CrashMessage: \{ \x22session \$token\x22 \} may put"
        Objects.requireNonNull(value, "session $token") // want "^CrashMessage: \x22session \$token\x22 may put"
        java.util.Objects.requireNonNull(value, token) // want "^CrashMessage: token may put"
        listOf(token).forEach(::error) // want "^CrashMessage: ::error may put"
        listOf(token).forEach(::TODO) // want "^CrashMessage: ::TODO may put"
        check(flag) { // want "^CrashMessage: \{ \x22session \$token\x22 \} may put"
            "session $token"
        }

        // Found at their imports alone, below and above: a throwable or error renamed.
        fail("session")
        Failure(token)

        // Allowed: fixed text, a lazy message that returns it, no message, a method of that name on a value, and a
        // template that makes no crash's message.
        error("the session is gone")
        TODO()
        check(flag)
        check(value = flag) { "the session is gone" }
        require(flag) { """the session is gone""" }
        checkNotNull(value)
        Objects.requireNonNull(value, "the session is gone")
        reporter.error("session $token")
        reporter.check(flag) { "session $token" }
        val shown = "session $token"
        reporter.error(shown)
    }

    // A throwable's message built in its arguments, written out or not, at each mark.
    fun makeThrowables(cause: Exception): List<Throwable> =
        listOf(
            IllegalStateException("session $token"), // want "^CrashMessage: \x22session \$token\x22 may put"
            IllegalArgumentException("session " + token, cause), // want "^CrashMessage: \x22session \x22 \+ token may put"
            RuntimeException("session %s".format(token)), // want "^CrashMessage: \x22session %s\x22.format\(token\) may put"
            UnsupportedOperationException(String.format("session %s", token)), // want "^CrashMessage: String.format\(\x22session %s\x22, token\) may put"
            java.lang.IllegalStateException("session $token"), // want "^CrashMessage: \x22session \$token\x22 may put"
            Throwable("session $token"), // want "^CrashMessage: \x22session \$token\x22 may put"
            AssertionError("session $token"), // want "^CrashMessage: \x22session \$token\x22 may put"
            ReadException("session $token"), // want "^CrashMessage: \x22session \$token\x22 may put"
            SessionException.Expired("session $token"), // want "^CrashMessage: \x22session \$token\x22 may put"
            // Allowed: fixed text, a cause, and a throwable of a name that says it is one.
            IllegalStateException("the session is gone", cause),
            IllegalStateException(cause),
            StateException("the session is gone"),
            // Not seen: a message held in a value, which without types may be a cause.
            IllegalStateException(token),
        )
}

// Reporter is any value with methods named error and check.
class Reporter {
    fun error(text: String) = text // want "^VerbFirst: error does not begin with a verb"

    fun check(
        flag: Boolean,
        message: () -> String,
    ) = if (flag) "" else message()
}

// A throwable's class: its message built at its supertype or super(...), a data class, a message or toString that is
// not a literal, and a name that is no throwable's, at each mark.
sealed class SessionException(
    token: String,
) : Exception("session $token") { // want "^CrashMessage: \x22session \$token\x22 may put"
    class Expired( // want "^CrashMessage: class Expired may put"
        token: String,
    ) : SessionException(token)
}

class Gone( // want "^CrashMessage: class Gone may put"
    token: String,
) : IllegalStateException(token)

data class LeakException( // want "^CrashMessage: data class LeakException may put"
    val token: String,
) : Exception()

class SecondaryException : Exception {
    constructor(token: String) : super("session $token") // want "^CrashMessage: \x22session \$token\x22 may put"
}

class OverrideException(
    private val token: String,
) : Exception() {
    override val message: String get() = "session $token" // want "^CrashMessage: val message may put"

    override fun toString() = token // want "^CrashMessage: fun toString may put"
}

object SignedOut : Exception() {
    private val shown = SignedOut::class.simpleName

    override val message: String? get() = shown // want "^CrashMessage: val message may put"
}

typealias Oops = IllegalStateException // want "^CrashMessage: typealias Oops = IllegalStateException may put"
typealias MaybeOops = IllegalStateException? // want "^CrashMessage: typealias MaybeOops = IllegalStateException\? may put"

// Allowed: a throwable named as one, its message fixed, and an alias that says it is one.
class StateException(
    message: String,
) : IllegalStateException(message)

class FixedException : Exception("the session is gone") {
    override val message = "the session is gone"
}

typealias ReadFailedException = ReadException

// A throwable whose name ends in Error, its message built, at each mark.
fun makeErrors(token: String): List<Throwable> =
    listOf(
        InternalError("session $token"), // want "^CrashMessage: \x22session \$token\x22 may put"
        OutOfMemoryError("session $token"), // want "^CrashMessage: \x22session \$token\x22 may put"
        LinkageError("session " + token), // want "^CrashMessage: \x22session \x22 \+ token may put"
        java.lang.VirtualMachineError("session $token"), // want "^CrashMessage: \x22session \$token\x22 may put"
        // Allowed: a throwable whose name ends in Error, its message fixed.
        StateError("the session is gone"),
    )

// Allowed: a name that ends in Error says it is a throwable's.
class StateError(
    message: String,
) : IllegalStateException(message)

typealias ReadError = ReadException

// A throwable's constructor passed where a function goes, which makes a message of whatever it is given, at each mark.
fun passReferences(
    tokens: List<String>,
    causes: List<Throwable>,
): List<Any?> =
    tokens.map(::IllegalStateException) + // want "^CrashMessage: ::IllegalStateException may put"
        tokens.map(::InternalError) + // want "^CrashMessage: ::InternalError may put"
        tokens.map(::Throwable) + // want "^CrashMessage: ::Throwable may put"
        // Allowed: a throwable's message read, and its class named.
        causes.map(Throwable::message) +
        listOf(IllegalStateException::class)
