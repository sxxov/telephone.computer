package computer.telephone.designsystem

import android.os.Build

// designsystem: the tokens make dimensions, colours and fonts from numbers, its motion animates and it absorbs the
// platform's differences, so no rule of feature modules applies.
@Composable
fun tokens() {
    listOf(16.dp, 14.sp, 1.5.em, Dp(4f), Color(0xFF000000), Color.Red, FontFamily(Font(R.font.inter)))
    val alpha by animateFloatAsState(1f)
    AnimatedContent(Build.VERSION.SDK_INT >= 31) { Text("$it") }
}
