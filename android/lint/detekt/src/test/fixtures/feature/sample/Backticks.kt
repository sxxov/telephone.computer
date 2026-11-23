package computer.telephone.feature.sample

// A name in backticks is the name itself to Kotlin, so each rule reads it without them, at each mark.
@Composable
fun Backticks(
    open: Boolean,
    gap: Float,
    black: Long,
) {
    `Crossfade`(open) { shown -> // want "^AdHocAnimation: Crossfade animates ad hoc"
        Text("$shown")
    }
    val alpha by `animateFloatAsState`(gap) // want "^AdHocAnimation: animateFloatAsState animates ad hoc"
    val styles =
        listOf(
            `Dp`(gap), // want "^RawDimension: `Dp`\(gap\) makes a dimension"
            `Color`(black), // want "^RawColor: `Color`\(black\) makes a colour"
            `Color`.Red, // want "^RawColor: `Color`.Red makes a colour"
            `colorResource`(R.color.page), // want "^RawColor: `colorResource`\(R.color.page\) makes a colour"
            `FontFamily`(Typeface.DEFAULT), // want "^RawFont: FontFamily\(...\) makes a font"
            // Allowed: no colour, named in backticks.
            Color.`Unspecified`,
        )
}

fun showBackticks(): String {
    if (`Build`.VERSION.SDK_INT >= S) return "new" // want "^PlatformCheck: `Build`.VERSION checks the platform"
    return "old"
}
