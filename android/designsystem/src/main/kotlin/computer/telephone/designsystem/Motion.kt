package computer.telephone.designsystem

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedContentTransitionScope
import androidx.compose.animation.ContentTransform
import androidx.compose.animation.SizeTransform
import androidx.compose.animation.core.AnimationState
import androidx.compose.animation.core.FiniteAnimationSpec
import androidx.compose.animation.core.animateTo
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.material3.MotionScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier

// Motion is designsystem's, and this file's alone: detekt's AdHocAnimation finds Compose's animation APIs anywhere
// else, in a feature module or the rest of designsystem (RFC 6.4). The system animates its own components through
// TelephoneMotion, and a list animates its own rows (Modifier.animateItem), so neither comes through ContentSwitch.

// TelephoneMotion is Material 3 Expressive's motion scheme from the tokens' springs: spatial ones move position and
// size, effects ones fade colour and opacity.
internal object TelephoneMotion : MotionScheme {
    override fun <T> defaultSpatialSpec(): FiniteAnimationSpec<T> = Tokens.Motion.spatialDefault()

    override fun <T> fastSpatialSpec(): FiniteAnimationSpec<T> = Tokens.Motion.spatialFast()

    override fun <T> slowSpatialSpec(): FiniteAnimationSpec<T> = Tokens.Motion.spatialSlow()

    override fun <T> defaultEffectsSpec(): FiniteAnimationSpec<T> = Tokens.Motion.effectsDefault()

    override fun <T> fastEffectsSpec(): FiniteAnimationSpec<T> = Tokens.Motion.effectsFast()

    override fun <T> slowEffectsSpec(): FiniteAnimationSpec<T> = Tokens.Motion.effectsSlow()
}

// How a ContentSwitch's new content arrives.
enum class SwitchMotion {
    // It fades in over the old, which fades out: the same thing, now arrived (C146).
    Fade,

    // It rises from below as it fades in, and the old one fades: something new taking the place.
    Rise,
}

// ContentSwitch is the one owner of motion in the app (RFC 6.4): it shows the content for a value, and when the value
// changes the old content leaves and the new one enters on the tokens' springs, its size following on the spatial
// spring. A screen that changes what it shows (a placeholder becoming its content, the reply sheet becoming its strip)
// says so with a ContentSwitch. The system's Remove animations makes every switch instant, as it does the system's own.
@Composable
fun <T> ContentSwitch(
    value: T,
    modifier: Modifier = Modifier,
    motion: SwitchMotion = SwitchMotion.Fade,
    content: @Composable (T) -> Unit,
) {
    AnimatedContent(
        targetState = value,
        modifier = modifier,
        transitionSpec = { transition(motion) },
        label = "ContentSwitch",
    ) { shown -> content(shown) }
}

private fun <T> AnimatedContentTransitionScope<T>.transition(motion: SwitchMotion): ContentTransform {
    val enter =
        when (motion) {
            SwitchMotion.Fade -> {
                fadeIn(Tokens.Motion.effectsDefault())
            }

            SwitchMotion.Rise -> {
                slideInVertically(Tokens.Motion.spatialDefault()) { height -> height } +
                    fadeIn(Tokens.Motion.effectsDefault())
            }
        }
    return enter togetherWith fadeOut(Tokens.Motion.effectsDefault()) using
        SizeTransform(clip = false) { _, _ -> Tokens.Motion.spatialDefault() }
}

// riseToStart scrolls a list back to rest at its first item on the glide spring, the one a send rises on (C150), so a
// list laid out from the bottom up rises to its newest row. Where that item is laid out, the spring aims at it exactly.
// Until then it aims at an estimate from the items in view, and re-aims at the item once the list lays it out, keeping
// its speed, so the motion neither jumps nor stalls. The list's own animateScrollToItem does the same on a far stiffer
// spring.
suspend fun LazyListState.riseToStart() {
    scroll {
        val motion = AnimationState(0f)
        var exact = distanceToStart()
        var target = exact ?: estimatedDistanceToStart()
        var scrolled = 0f
        do {
            var reaimed = false
            motion.animateTo(target, Tokens.Motion.spatialGlide(), sequentialAnimation = true) {
                scrolled += scrollBy(value - scrolled)
                if (exact == null) {
                    distanceToStart()?.let {
                        exact = scrolled + it
                        target = scrolled + it
                        reaimed = true
                        cancelAnimation()
                    }
                }
            }
        } while (reaimed)
    }
}

// The scroll that brings the first item to rest at the start, when the list has laid it out. An item past the start
// has a negative offset, so the scroll back to it is that offset.
private fun LazyListState.distanceToStart(): Float? =
    layoutInfo.visibleItemsInfo
        .firstOrNull { it.index == 0 }
        ?.offset
        ?.toFloat()

// The same, estimated from the items in view: each item before them as tall as their average.
private fun LazyListState.estimatedDistanceToStart(): Float {
    val items = layoutInfo.visibleItemsInfo
    val first = items.firstOrNull() ?: return 0f
    val pitch = items.sumOf { it.size + layoutInfo.mainAxisItemSpacing } / items.size
    return (first.offset - first.index * pitch).toFloat()
}

// A placeholder row that becomes its content: both states, one under the other, since a snapshot shows no motion.
@BoardPreviews
@Composable
private fun ContentSwitchPreview() {
    Board(Page.Screen) {
        Sample("Before: a placeholder at its final size") {
            ContentSwitch(false) { arrived -> SwitchedRow(arrived) }
        }
        Sample("After: the content, faded in over it") {
            ContentSwitch(true) { arrived -> SwitchedRow(arrived) }
        }
    }
}

@Composable
private fun SwitchedRow(arrived: Boolean) {
    ChatListRow(
        sampleChat("Aisyah Rahman", "AR", samplePreview("See you at the station")).copy(unread = 2),
        "09:41",
        Modifier
            .background(TelephoneTheme.colors.surfaceScreenRaised)
            .padding(horizontal = Tokens.Layout.screenMarginList),
        placeholder = !arrived,
    )
}
