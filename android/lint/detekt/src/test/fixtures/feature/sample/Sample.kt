package computer.telephone.feature.sample

// A feature module: every dimension, colour and font made here is a finding, at its mark.
fun dimensions() {
    listOf(
        16.dp, // want "^RawDimension: 16.dp makes a dimension from a number"
        -4.dp, // want "^RawDimension: "
        14.sp, // want "^RawDimension: "
        1.5.em, // want "^RawDimension: "
        GAP.dp, // want "^RawDimension: GAP.dp "
        Dp(4f), // want "^RawDimension: Dp\(4f\) "
        // A written 0 is no value, as on iOS.
        0.dp,
        0f.dp,
        Dp(0f),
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
        androidx.compose.ui.graphics.Color.Red, // want "^RawColor: androidx.compose.ui.graphics.Color.Red "
        androidx.compose.ui.graphics.Color(0xFF000000), // want "^RawColor: Color\(0xFF000000\) "
        android.graphics.Color.parseColor("#000000"), // want "^RawColor: android.graphics.Color.parseColor\(.#000000.\) "
        android.graphics.Color.RED, // want "^RawColor: android.graphics.Color.RED "
        parseColor("#000000"), // want "^RawColor: parseColor\(.#000000.\) "
        "#000000".toColorInt(), // want "^RawColor: toColorInt\(\) "
        Color.Unspecified,
        Color.Transparent,
        MaterialTheme.colorScheme.primary,
    )
}

fun fonts() {
    listOf(
        FontFamily(Font(R.font.inter)), // want "^RawFont: FontFamily\(...\) makes a font"
        Font(R.font.inter, FontWeight.Bold), // want "^RawFont: Font\(...\) "
        androidx.compose.ui.text.font.FontFamily(Typeface.DEFAULT), // want "^RawFont: FontFamily\(...\) "
        MaterialTheme.typography.bodyLarge,
        FontWeight.Bold,
        // A system family, as iOS's system designs.
        FontFamily.Monospace,
    )
}

private const val GAP = 16
