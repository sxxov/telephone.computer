package computer.telephone.designsystem

import androidx.compose.animation.core.AnimationState
import androidx.compose.animation.core.animateTo
import androidx.compose.foundation.lazy.LazyListState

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
