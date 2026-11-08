package computer.telephone.designsystem

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.fadeIn

// designsystem's Motion.kt: the one place the app animates, so no finding here.
@Composable
fun <T> ContentSwitch(
    value: T,
    content: @Composable (T) -> Unit,
) {
    AnimatedContent(value, transitionSpec = { fadeIn() togetherWith fadeOut() }) { content(it) }
}
