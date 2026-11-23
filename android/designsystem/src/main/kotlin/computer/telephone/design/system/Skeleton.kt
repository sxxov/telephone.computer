package computer.telephone.design.system

import androidx.compose.foundation.text.InlineTextContent
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.takeOrElse
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextOverflow

// Skeleton draws its content as a skeleton while it is still arriving (C146), as iOS's placeholder redaction does: the
// content keeps its own layout, so it is at its final size, and each line of words is a bar of the skeleton's ink.
// Every text a component draws through SkeletonText, or with Modifier.skeleton, takes part; the component hides its
// marks and pictures itself.
@Composable
internal fun Skeleton(
    active: Boolean,
    content: @Composable () -> Unit,
) {
    CompositionLocalProvider(localSkeleton provides active, content = content)
}

// Whether the content is inside an active Skeleton.
@Composable
@ReadOnlyComposable
internal fun skeletonActive(): Boolean = localSkeleton.current

// SkeletonInk sets the bars' ink for its content: the skeleton's ink, or skeleton.onMine on the person's own bubble,
// where the skeleton's ink would vanish into the near-black light bubble.
@Composable
internal fun SkeletonInk(
    ink: Color,
    content: @Composable () -> Unit,
) {
    CompositionLocalProvider(localSkeletonInk provides ink, content = content)
}

// The bars' ink where the content is: SkeletonInk's, or else the skeleton's ink.
@Composable
@ReadOnlyComposable
internal fun skeletonInk(): Color = localSkeletonInk.current.takeOrElse { TelephoneTheme.colors.skeletonInk }

// SkeletonText is a component's text: the system's Text, at most lines.last lines and, past them, an ellipsis, and at
// least lines.first, so a row keeps its height; inside an active Skeleton, a bar in place of each line.
@Composable
internal fun SkeletonText(
    text: String,
    style: TextStyle,
    color: Color,
    modifier: Modifier = Modifier,
    lines: IntRange = 1..Int.MAX_VALUE,
) {
    SkeletonText(AnnotatedString(text), style.copy(color = color), modifier, lines)
}

// SkeletonText of a styled text, in its style's colour, with what its inline content names drawn in its place.
@Composable
internal fun SkeletonText(
    text: AnnotatedString,
    style: TextStyle,
    modifier: Modifier = Modifier,
    lines: IntRange = 1..Int.MAX_VALUE,
    inlineContent: Map<String, InlineTextContent> = emptyMap(),
) {
    val laid = remember { Laid() }
    Text(
        text = text,
        style = style,
        minLines = lines.first,
        maxLines = lines.last,
        overflow = TextOverflow.Ellipsis,
        inlineContent = inlineContent,
        onTextLayout = { laid.value = it },
        modifier = modifier.skeleton(skeletonActive(), laid, skeletonInk()),
    )
}

// skeleton draws a text, whose layout laid holds, as a bar for each of its lines while active, which says nothing to
// accessibility.
internal fun Modifier.skeleton(
    active: Boolean,
    laid: Laid,
    ink: Color,
): Modifier =
    if (active) {
        clearAndSetSemantics {}.drawWithContent { laid.value?.let { drawBars(it, ink) } }
    } else {
        this
    }

// readAsOne makes a component one node for a screen reader, its words read together. As a skeleton it is no node at
// all, as iOS hides a skeleton (accessibilityHidden): its words are bars, so the node would be a stop that says
// nothing.
internal fun Modifier.readAsOne(skeleton: Boolean): Modifier =
    if (skeleton) clearAndSetSemantics {} else semantics(mergeDescendants = true) {}

// A text's last layout, which its modifiers read: set while it measures, so it is no state to recompose on.
internal class Laid {
    var value: TextLayoutResult? = null
}

// Whether the content is still arriving, which Skeleton provides.
private val localSkeleton = compositionLocalOf { false }

// The bars' ink, which SkeletonInk provides; unspecified outside one.
private val localSkeletonInk = compositionLocalOf { Color.Unspecified }

// One bar for each line, across its words and a little shorter than the line, so the bars of two lines stand apart.
private fun DrawScope.drawBars(
    layout: TextLayoutResult,
    ink: Color,
) {
    for (line in 0 until layout.lineCount) {
        val top = layout.getLineTop(line)
        val height = layout.getLineBottom(line) - top
        val inset = height * BAR_INSET
        val left = layout.getLineLeft(line)
        val right = layout.getLineRight(line)
        if (right > left) {
            val bar = height - 2 * inset
            drawRoundRect(
                color = ink,
                topLeft = Offset(left, top + inset),
                size = Size(right - left, bar),
                cornerRadius = CornerRadius(bar / 2),
            )
        }
    }
}

// The share of a line's height left clear above and below its bar.
private const val BAR_INSET = 0.2f
