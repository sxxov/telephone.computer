package computer.telephone.design.system

import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.Dp

// The content fades out toward its foot: over its whole height, or with length, over its last length alone, and only
// while shown says so. shown is read as the content draws, so the fade follows a scroll in the same frame.
internal fun Modifier.fadeDown(
    length: Dp? = null,
    shown: () -> Boolean = { true },
) = graphicsLayer(compositingStrategy = CompositingStrategy.Offscreen).drawWithContent {
    drawContent()
    if (shown()) {
        val start = length?.let { (size.height - it.toPx()).coerceAtLeast(0f) } ?: 0f
        drawRect(
            Brush.verticalGradient(listOf(Color.Black, Color.Transparent), startY = start, endY = size.height),
            blendMode = BlendMode.DstIn,
        )
    }
}
