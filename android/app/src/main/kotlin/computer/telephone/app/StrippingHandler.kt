package computer.telephone.app

import java.util.Collections
import java.util.IdentityHashMap

// StrippingHandler hands an uncaught throwable on to the default handler it replaced as a copy with no message, so a
// field a library exception quotes (Kotlin's NumberFormatException quotes the text it could not parse) reaches no crash
// report (C21). Android's default handler gives what it is handed to the system's crash report, which DropBox and Play
// vitals keep. Logcat keeps the original: the platform's pre-handler logs it, message and all, before any default
// handler runs, and no app can replace that one.
//
// A copy is of the throwable's own class, made by its no-arg constructor, if that copy holds the original's frames, a
// copy of its cause and copies of its suppressed throwables, and its message, localized message and toString say
// nothing but its class's name. Otherwise it is a StrippedThrowable, which holds the same. An edge of a cycle back to a
// throwable still being copied is left out, so the copy's trace ends where the original's prints CIRCULAR REFERENCE.
internal class StrippingHandler(
    private val previous: Thread.UncaughtExceptionHandler,
) : Thread.UncaughtExceptionHandler {
    // Copying runs the classes' constructors, which may fail in any way, as they may once memory has run out; then the
    // handler hands on a StrippedThrowable alone, still with no message.
    override fun uncaughtException(
        thread: Thread,
        throwable: Throwable,
    ) {
        val copy = runCatching { Copies().of(throwable) }.getOrNull()
        previous.uncaughtException(thread, copy ?: StrippedThrowable())
    }

    companion object {
        // install puts a StrippingHandler in front of the process's default handler. The app calls it before any code
        // of its own runs.
        fun install() {
            val previous = Thread.getDefaultUncaughtExceptionHandler() ?: return
            Thread.setDefaultUncaughtExceptionHandler(StrippingHandler(previous))
        }
    }
}

// StrippedThrowable stands in for an uncaught throwable whose class makes no copy that says only its name, so the crash
// report names this class over the original's frames.
internal class StrippedThrowable : Throwable()

// Copies makes one uncaught throwable's copies, each original's once, so a throwable that two others hold is one copy.
private class Copies {
    private val made = IdentityHashMap<Throwable, Throwable>()
    private val copying = Collections.newSetFromMap(IdentityHashMap<Throwable, Boolean>())

    // of answers null only for a throwable already being copied: the edge back to it closes a cycle.
    fun of(original: Throwable): Throwable? =
        made[original] ?: if (copying.add(original)) copy(original).also { made[original] = it } else null

    private fun copy(original: Throwable): Throwable {
        val frames = original.stackTrace
        val cause = original.cause?.let(::of)
        val suppressed = original.suppressed.mapNotNull(::of)
        return sameClass(original, frames, cause, suppressed)
            ?: StrippedThrowable().also { it.holds(frames, cause, suppressed) }
    }

    // A copy of the original's class from its no-arg constructor, or null if there is none, it fails, or its copy does
    // not hold what it is given or says more than its class's name.
    private fun sameClass(
        original: Throwable,
        frames: Array<StackTraceElement>,
        cause: Throwable?,
        suppressed: List<Throwable>,
    ): Throwable? =
        runCatching {
            val constructor = original.javaClass.getDeclaredConstructor()
            constructor.isAccessible = true
            constructor.newInstance().takeIf { it.holds(frames, cause, suppressed) && it.saysOnlyItsClass() }
        }.getOrNull()
}

// holds gives a new throwable these frames, cause and suppressed throwables, and says whether it then holds them: a
// class may set its cause in its constructor or answer one of its own, keep no frames, or keep no suppressed ones.
private fun Throwable.holds(
    frames: Array<StackTraceElement>,
    cause: Throwable?,
    suppressed: List<Throwable>,
): Boolean {
    if (cause != null) initCause(cause)
    stackTrace = frames
    suppressed.forEach(::addSuppressed)
    val kept = this.suppressed
    return this.cause === cause &&
        stackTrace.contentEquals(frames) &&
        kept.size == suppressed.size &&
        kept.indices.all { kept[it] === suppressed[it] }
}

private fun Throwable.saysOnlyItsClass() = message == null && localizedMessage == null && toString() == javaClass.name
