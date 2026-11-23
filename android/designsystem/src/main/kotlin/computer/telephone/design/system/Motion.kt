package computer.telephone.design.system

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
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.isActive
import kotlin.math.abs

// Motion is designsystem's, and this file's alone: detekt's AdHocAnimation finds Compose's animation APIs anywhere
// else, in a feature module or the rest of designsystem (RFC 6.4), a list's animated scrolls included, since a list's
// scroll animates by glideToStart alone. The system animates its own components through TelephoneMotion, and a list
// animates its own rows (Modifier.animateItem), so neither comes through ContentSwitch.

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
        transitionSpec = { makeTransition(motion) },
        label = "ContentSwitch",
    ) { shown -> content(shown) }
}

private fun <T> AnimatedContentTransitionScope<T>.makeTransition(motion: SwitchMotion): ContentTransform {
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

// glideToStart is a list's glide, the one scroll that animates (RFC 6.4) and the twin of iOS's ScrollGlide: it brings
// a list to rest at its first item on the glide spring, the one a send rises on (C150), so a list laid out from the
// bottom up rises to its newest row. It follows the start to where it stands. Where the first item is laid out it aims
// at it exactly, and until then at an estimate from the items in view; whenever a frame's layout moves that aim (the
// list lays the item out, or a new first item arrives during the glide) it re-aims from where it is, at the speed it
// has, so the motion neither jumps nor stalls, as a glide on iOS adds to one under way. The person's own scroll catches
// the glide where it is, and the glide returns. A list that cannot scroll toward its start, being there or too short to
// fill its view, has nowhere to glide. The list's own animateScrollToItem rises on a far stiffer spring.
suspend fun LazyListState.glideToStart() {
    if (!canScrollBackward) return
    try {
        scroll {
            val motion = AnimationState(0f)
            var target = measureDistanceToStart() ?: estimateDistanceToStart()
            var scrolled = 0f
            do {
                var reaimed = false
                motion.animateTo(target, Tokens.Motion.spatialGlide(), sequentialAnimation = true) {
                    scrolled += scrollBy(value - scrolled)
                    val aim = scrolled + (measureDistanceToStart() ?: estimateDistanceToStart())
                    if (abs(aim - target) > ROUNDING) {
                        target = aim
                        reaimed = true
                        cancelAnimation()
                    }
                }
            } while (reaimed)
        }
    } catch (caught: CancellationException) {
        // The person's scroll took the list from the glide. Anything else cancels whoever asked for it.
        if (!currentCoroutineContext().isActive) throw caught
    }
}

// How far a glide's aim may move without a re-aim: the list lays its items out on whole pixels, so its distances are
// rounded by up to one.
private const val ROUNDING = 1f

// The scroll that brings the first item to rest at the start, when the list has laid it out. An item past the start
// has a negative offset, so the scroll back to it is that offset.
private fun LazyListState.measureDistanceToStart(): Float? =
    layoutInfo.visibleItemsInfo
        .firstOrNull { it.index == 0 }
        ?.offset
        ?.toFloat()

// The same, estimated from the items in view: each item before them as tall as their average.
private fun LazyListState.estimateDistanceToStart(): Float {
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
        makeSampleChat("Aisyah Rahman", "AR", makeSamplePreview("See you at the station")).copy(unread = 2),
        "09:41",
        Modifier
            .background(TelephoneTheme.colors.surfaceScreenRaised)
            .padding(horizontal = Tokens.Layout.screenMarginList),
        placeholder = !arrived,
    )
}
