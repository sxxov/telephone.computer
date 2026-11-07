package computer.telephone.feature.sample

// A feature module's test: its counts, frames and indexes are no token's, so RawNumber leaves them
// (docs/proposals/0012). The feature's other rules still hold it.
class SampleTest {
    fun steps(gap: Float) {
        val rows = List(30) { it }
        repeat(120) { rows.take(15) }
        listOf(0.5f, 2L, 1e3, 0x1F)
        gap.dp // want "^RawDimension: gap.dp "
    }
}
