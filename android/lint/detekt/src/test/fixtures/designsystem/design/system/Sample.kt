package computer.telephone.design.system

import android.os.Build

// designsystem: the tokens make dimensions, colours and fonts from numbers and it absorbs the platform's differences,
// so those rules of feature modules do not apply. Its motion is Motion.kt's alone, so an animation here is a finding.
@Composable
fun tokens() {
    listOf(16.dp, 14.sp, 1.5.em, Dp(4f), Color(0xFF000000), Color.Red, FontFamily(Font(R.font.inter)))
    val alpha by animateFloatAsState(1f) // want "^AdHocAnimation: animateFloatAsState "
    AnimatedContent(Build.VERSION.SDK_INT >= 31) { Text("$it") } // want "^AdHocAnimation: AnimatedContent "
}
