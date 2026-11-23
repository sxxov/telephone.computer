package computer.telephone.lint.detekt

import org.junit.jupiter.api.Test
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertTrue

// detekt sees a file by its absolute path, and kept.txt names it from the repository's root, so a name is kept where
// the path ends in its file, and nowhere else.
class KeptTest {
    private val kept = Kept.parse("# a comment\nBotIntent core/bridge/bridge.go # upstream's name\n")

    @Test
    fun aNameIsKeptInItsFileAlone() {
        assertTrue(kept.holds("BotIntent", "/repo/core/bridge/bridge.go"))
        assertFalse(kept.holds("BotIntent", "/repo/core/harness/bridge.go"))
        assertFalse(kept.holds("BotIntent", "/repo/xcore/bridge/bridge.go"))
        assertFalse(kept.holds("Other", "/repo/core/bridge/bridge.go"))
    }

    @Test
    fun aLineWithoutItsFileFails() {
        assertFailsWith<IllegalStateException> { Kept.parse("BotIntent\n") }
    }

    @Test
    fun theRepositorysListsParse() {
        Kept.load()
        Lexicon.load()
    }
}
