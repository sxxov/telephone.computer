package computer.telephone.feature.sample

// A feature module: every dimension, colour and font made here is a finding, at its mark.
fun showDimensions(gap: Float) {
    listOf(
        GAP.dp, // want "^RawDimension: GAP.dp makes a dimension from a number"
        gap.sp, // want "^RawDimension: gap.sp "
        Dp(gap), // want "^RawDimension: Dp\(gap\) "
        // A number written there is RawNumber's finding, once.
        16.dp, // want "^RawNumber: 16 is a number"
        -4.dp, // want "^RawNumber: 4 "
        14.sp, // want "^RawNumber: 14 "
        1.5.em, // want "^RawNumber: 1.5 "
        Dp(4f), // want "^RawNumber: 4f "
        // A written 0 is no value, as on iOS.
        0.dp,
        0f.dp,
        Dp(0f),
        Spacing.medium,
        Dp.Unspecified,
        Dp.Hairline,
    )
}

fun showColours() {
    listOf(
        // A colour's number is a number too, so a colour written as one is found twice.
        Color(0xFF000000), // want "^RawColor: Color\(0xFF000000\) makes" // want "^RawNumber: 0xFF000000 is a number"
        Color.Red, // want "^RawColor: Color.Red "
        Color.hsv(0f, 0f, 0f), // want "^RawColor: "
        androidx.compose.ui.graphics.Color.Red, // want "^RawColor: androidx.compose.ui.graphics.Color.Red "
        androidx.compose.ui.graphics.Color(black), // want "^RawColor: Color\(black\) "
        android.graphics.Color.parseColor("#000000"), // want "^RawColor: android.graphics.Color.parseColor\(.#000000.\) "
        android.graphics.Color.RED, // want "^RawColor: android.graphics.Color.RED "
        parseColor("#000000"), // want "^RawColor: parseColor\(.#000000.\) "
        "#000000".toColorInt(), // want "^RawColor: toColorInt\(\) "
        colorResource(R.color.page), // want "^RawColor: colorResource\(R.color.page\) "
        ContextCompat.getColor(context, R.color.page), // want "^RawColor: getColor\(context, R.color.page\) "
        context.getColor(R.color.page), // want "^RawColor: getColor\(R.color.page\) "
        resources.getColor(R.color.page, theme), // want "^RawColor: getColor\(R.color.page, theme\) "
        ContextCompat.getColorStateList(context, R.color.page), // want "^RawColor: getColorStateList\(context, "
        Color.Unspecified,
        Color.Transparent,
        MaterialTheme.colorScheme.primary,
    )
}

fun showFonts() {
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

private const val GAP = 16 // want "^RawNumber: 16 "
