package computer.telephone.feature.sample

// A feature module writes no number but 0: each is a finding, at its mark, wherever detekt's MagicNumber would let it
// pass. A comment may still say 12, and a string may hold "12".

private const val Gap = 12 // want "^RawNumber: 12 is a number: take it from designsystem's tokens, or a limit from the core"

class Limits {
    companion object {
        val most = 3 // want "^RawNumber: 3 "
    }
}

@Preview(fontScale = 2f) // want "^RawNumber: 2f "
@Composable
fun Numbers(names: List<String>) {
    val padding = 12.dp // want "^RawNumber: 12 "
    val spacing = Gap.dp // want "^RawDimension: Gap.dp "
    Text(names.first(), maxLines = 2) // want "^RawNumber: 2 "
    val last = names.size - 1 // want "^RawNumber: 1 "
    val missing = -1 // want "^RawNumber: 1 "
    val shown = names.take(1_000) // want "^RawNumber: 1_000 "
    val mask = 0x1F // want "^RawNumber: 0x1F "
    val since = 2L // want "^RawNumber: 2L "
    val half = 0.5f // want "^RawNumber: 0.5f "
    val large = 1e3 // want "^RawNumber: 1e3 "
    // A written 0 is no value, as on iOS.
    listOf(0, 0f, 0.0, 0L, 0.dp, Dp(0f), names.getOrNull(0), "12", '1')
}
