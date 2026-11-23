package computer.telephone.app

import org.junit.jupiter.api.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertSame
import kotlin.test.assertTrue

private const val SENTINEL = "sentinel-5d0a"

// What a StrippingHandler hands on to the handler it replaced, for a throwable on the thread it is given.
private fun passThroughHandler(throwable: Throwable): Throwable {
    val handed = mutableListOf<Throwable>()
    StrippingHandler { _, thrown -> handed += thrown }.uncaughtException(Thread.currentThread(), throwable)
    return handed.single()
}

// Each throwable in a trace: its cause and suppressed throwables, each once.
private fun Throwable.listAll(seen: MutableSet<Throwable> = mutableSetOf()): List<Throwable> =
    if (!seen.add(this)) {
        emptyList()
    } else {
        listOf(this) + listOfNotNull(cause).flatMap { it.listAll(seen) } + suppressed.flatMap { it.listAll(seen) }
    }

// The copy and the original are alike but for their messages: each class kept or stood in for, with the same frames.
private fun assertCopied(
    original: Throwable,
    copy: Throwable,
) {
    val trace = copy.stackTraceToString()
    assertFalse(SENTINEL in trace, trace)
    val originals = original.listAll()
    val copies = copy.listAll()
    assertEquals(originals.size, copies.size, trace)
    originals.zip(copies).forEach { (from, to) ->
        assertNull(to.message, trace)
        assertContentEquals(from.stackTrace, to.stackTrace, trace)
        if (to !is StrippedThrowable) assertSame(from.javaClass, to.javaClass, trace)
    }
}

// A constructor this class has not, so it is copied as a StrippedThrowable.
private class QuotingException(
    text: String,
) : Exception(text)

// A message its no-arg constructor sets, which a copy may not say.
private class NotedException : Exception("noted")

// A cause that cannot be read, as nothing can be allocated once memory has run out.
private class UnreadableException : Exception() {
    override val cause: Throwable
        get() = throw OutOfMemoryError()
}

// What reaches the process's default handler from a thread crashing on its own, once install has run in front of a
// platform handler that records it. The handler the test found is put back.
private fun installAndCrash(): Throwable {
    val found = Thread.getDefaultUncaughtExceptionHandler()
    val handed = mutableListOf<Throwable>()
    try {
        Thread.setDefaultUncaughtExceptionHandler { _, thrown -> handed += thrown }
        StrippingHandler.install()
        val crashing = Thread { SENTINEL.toInt() }
        crashing.start()
        crashing.join()
    } finally {
        Thread.setDefaultUncaughtExceptionHandler(found)
    }
    return handed.single()
}

class StrippingHandlerTest {
    @Test
    fun installHandsACrashOnToThePlatformsHandlerStripped() {
        val handed = installAndCrash()

        assertIs<NumberFormatException>(handed)
        assertNull(handed.message)
    }

    @Test
    fun installWithNoPlatformHandlerFails() {
        val found = Thread.getDefaultUncaughtExceptionHandler()
        try {
            Thread.setDefaultUncaughtExceptionHandler(null)
            assertFailsWith<IllegalStateException> { StrippingHandler.install() }
        } finally {
            Thread.setDefaultUncaughtExceptionHandler(found)
        }
    }

    @Test
    fun whenCopyingFailsAStandInWithNoFramesIsHandedOn() {
        val copy = passThroughHandler(UnreadableException())

        assertIs<StrippedThrowable>(copy)
        assertNull(copy.message)
        assertNull(copy.cause)
        assertTrue(copy.stackTrace.isEmpty())
        assertTrue(copy.suppressed.isEmpty())
    }

    @Test
    fun aThreadsCrashOnAQuotingLibraryExceptionIsHandedOnWithItsClassAndFramesAlone() {
        val handed = mutableListOf<Pair<Thread, Throwable>>()
        val stripping = StrippingHandler { thread, thrown -> handed += thread to thrown }
        // The original too, as the platform's pre-handler sees it.
        val original = mutableListOf<Throwable>()
        val crashing = Thread { SENTINEL.toInt() }
        crashing.setUncaughtExceptionHandler { thread, thrown ->
            original += thrown
            stripping.uncaughtException(thread, thrown)
        }
        crashing.start()
        crashing.join()

        assertTrue(SENTINEL in original.single().message.orEmpty())
        val (thread, copy) = handed.single()
        assertSame(crashing, thread)
        assertIs<NumberFormatException>(copy)
        assertCopied(original.single(), copy)
    }

    @Test
    fun causesAndSuppressedThrowablesAreCopiedTheSameWay() {
        val parsing = runCatching { SENTINEL.toLong() }.exceptionOrNull()!!
        val pattern = runCatching { Regex("$SENTINEL(") }.exceptionOrNull()!!
        val original = IllegalStateException(SENTINEL, parsing).apply { addSuppressed(pattern) }

        val copy = passThroughHandler(original)

        assertIs<IllegalStateException>(copy)
        assertIs<NumberFormatException>(copy.cause)
        // PatternSyntaxException has no no-arg constructor.
        assertIs<StrippedThrowable>(copy.suppressed.single())
        assertCopied(original, copy)
    }

    @Test
    fun aClassWithoutANoArgConstructorOrWhoseOneSaysMoreOrSetsItsCauseIsStoodInFor() {
        listOf(
            QuotingException(SENTINEL),
            NotedException(),
            ExceptionInInitializerError(QuotingException(SENTINEL)),
        ).forEach { original ->
            val copy = passThroughHandler(original)

            assertIs<StrippedThrowable>(copy)
            assertCopied(original, copy)
        }
    }

    @Test
    fun aCycleOfCausesEndsWhereItWouldCircleBack() {
        val inner = IllegalArgumentException(SENTINEL)
        val outer = IllegalStateException(SENTINEL, inner)
        inner.initCause(outer)

        val copy = passThroughHandler(outer)

        assertIs<IllegalArgumentException>(copy.cause)
        assertNull(copy.cause?.cause)
        assertCopied(outer, copy)
    }

    @Test
    fun aThrowableHeldTwiceIsOneCopy() {
        val shared = IllegalArgumentException(SENTINEL)
        val original = IllegalStateException(SENTINEL, shared).apply { addSuppressed(shared) }

        val copy = passThroughHandler(original)

        assertSame(copy.cause, copy.suppressed.single())
        assertCopied(original, copy)
    }
}
