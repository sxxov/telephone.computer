package computer.telephone.feature.sample

// A feature module: every dimension and colour made here is a finding.
fun dimensions() {
    listOf(
        16.dp, // want "^RawDimension: 16.dp makes a dimension from a number"
        0.dp, // want "^RawDimension: "
        -4.dp, // want "^RawDimension: "
        14.sp, // want "^RawDimension: "
        1.5.em, // want "^RawDimension: "
        GAP.dp, // want "^RawDimension: GAP.dp "
        Dp(4f), // want "^RawDimension: Dp\(4f\) "
        Spacing.medium,
        Dp.Unspecified,
        Dp.Hairline,
    )
}

fun colours() {
    listOf(
        Color(0xFF000000), // want "^RawColor: Color\(0xFF000000\) makes a colour"
        Color.Red, // want "^RawColor: Color.Red "
        Color.hsv(0f, 0f, 0f), // want "^RawColor: "
        Color.Unspecified,
        Color.Transparent,
        MaterialTheme.colorScheme.primary,
    )
}

private const val GAP = 16
