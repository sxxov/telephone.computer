package computer.telephone.feature.sample

import androidx.compose.animation.* // want "^AdHocAnimation: import androidx.compose.animation.\* animates ad hoc"
import androidx.compose.animation.core.animateFloatAsState // want "^AdHocAnimation: import androidx.compose.animation.core.animateFloatAsState "
import androidx.compose.animation.fadeIn // want "^AdHocAnimation: import androidx.compose.animation.fadeIn "
import androidx.compose.foundation.lazy.LazyColumn

// Ad-hoc animation in a feature module, at each mark. A comment may still say animateFloatAsState.
@Composable
fun Motion(
    open: Boolean,
    target: Float,
    rows: List<String>,
    state: LazyListState,
    scroll: ScrollState,
    pager: PagerState,
) {
    val alpha by animateFloatAsState(if (open) target else 0f) // want "^AdHocAnimation: animateFloatAsState animates ad hoc"
    val tint by animateColorAsState(MaterialTheme.colorScheme.primary) // want "^AdHocAnimation: animateColorAsState "
    val gap by androidx.compose.animation.core.animateIntAsState(rows.size) // want "^AdHocAnimation: animateIntAsState "
    val offset = remember { Animatable(0f) } // want "^AdHocAnimation: Animatable "
    val transition = updateTransition(open) // want "^AdHocAnimation: updateTransition "
    val seek = rememberTransition(SeekableTransitionState(open)) // want "^AdHocAnimation: rememberTransition "
    val pulse = rememberInfiniteTransition() // want "^AdHocAnimation: rememberInfiniteTransition "
    LaunchedEffect(open) {
        animate(0f, target) { _, _ -> } // want "^AdHocAnimation: animate "
        animateDecay(0f, target, exponentialDecay()) { _, _ -> } // want "^AdHocAnimation: animateDecay "
    }
    AnimatedVisibility(open) { // want "^AdHocAnimation: AnimatedVisibility "
        Text("open")
    }
    AnimatedContent(open) { shown -> // want "^AdHocAnimation: AnimatedContent "
        Text("$shown")
    }
    Crossfade(open) { shown -> // want "^AdHocAnimation: Crossfade "
        Text("$shown")
    }
    Box(Modifier.animateContentSize()) // want "^AdHocAnimation: animateContentSize "
    // The list's own item animation is the list's, and its scroll moves on designsystem's glide alone.
    LazyColumn(state = state) {
        items(rows, key = { it }) { Text(it, Modifier.animateItem()) }
    }
    LaunchedEffect(rows) {
        state.glideToStart()
        state.animateScrollToItem(0) // want "^AdHocAnimation: animateScrollToItem "
        state.animateScrollBy(target) // want "^AdHocAnimation: animateScrollBy "
        scroll.animateScrollTo(0) // want "^AdHocAnimation: animateScrollTo "
        pager.animateScrollToPage(0) // want "^AdHocAnimation: animateScrollToPage "
    }
}
