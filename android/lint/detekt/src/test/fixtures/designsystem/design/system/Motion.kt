package computer.telephone.design.system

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

// A list's glide, the one scroll that animates.
suspend fun LazyListState.glideToStart() = animateScrollBy(-firstVisibleItemScrollOffset.toFloat(), spatialGlide())
