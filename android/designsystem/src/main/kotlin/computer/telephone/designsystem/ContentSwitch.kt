package computer.telephone.designsystem

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.SizeTransform
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier

// ContentSwitch is the one place a feature's content changes with motion (RFC 6.4): the old content fades out as the
// new one fades in, and the space between them springs from one size to the other, so what sits beside it, such as a
// list over the composer, moves with the spring and never jumps. Its first cut: the full one comes with design system
// v1 (V2-23), Reduce Motion's fade included.
@Composable
fun <S> ContentSwitch(
    state: S,
    modifier: Modifier = Modifier,
    content: @Composable (S) -> Unit,
) {
    AnimatedContent(
        targetState = state,
        modifier = modifier,
        transitionSpec = {
            (fadeIn(Tokens.Motion.effectsDefault()) togetherWith fadeOut(Tokens.Motion.effectsFast()))
                .using(SizeTransform(clip = true) { _, _ -> Tokens.Motion.spatialDefault() })
        },
        label = "ContentSwitch",
    ) { content(it) }
}
