@file:OptIn(ExperimentalMaterial3ExpressiveApi::class)

package computer.telephone.material

import android.graphics.Color
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.size
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.FilledTonalIconButton
import androidx.compose.material3.IconButton
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.IconButtonDefaults.IconButtonWidthOption
import androidx.compose.material3.IconButtonShapes
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedIconButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color as ComposeColor
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import expo.modules.kotlin.views.ComposeProps
import expo.modules.kotlin.views.FunctionalComposableScope
import expo.modules.kotlin.views.OptimizedComposeProps

/**
 * A Material 3 Expressive icon button at one of the token sizes (`@expo/ui` 57's icon buttons
 * have none). Material grows its touch target to 48 dp around a smaller container.
 */
@OptimizedComposeProps
data class IconButtonProps(
  /** The icon, the file a Material Symbol was drawn to. */
  val icon: String = "",
  /** What TalkBack says for the button, also while it is busy: the spinner has no words of its own. */
  val description: String = "",
  /** "standard", "filled", "tonal" or "outlined". */
  val variant: String = "standard",
  /** "xsmall" (32 dp), "small" (40 dp) or "medium" (56 dp). */
  val size: String = "small",
  /** "narrow", "uniform" or "wide": the container's width for its height. */
  val width: String = "uniform",
  /** "round" or "square". */
  val shape: String = "round",
  val disabled: Boolean = false,
  /** Its action runs: a spinner takes the place of the icon, and the button keeps its fill and colours. */
  val busy: Boolean = false,
  val containerColor: Color? = null,
  val contentColor: Color? = null,
  /** The fill and the glyph of the button while it is disabled: the app's one disabled look (AD0-112). */
  val disabledContainerColor: Color? = null,
  val disabledContentColor: Color? = null,
  /** The outline of an outlined icon button. */
  val borderColor: Color? = null
) : ComposeProps

private class IconButtonSize(val container: DpSize, val icon: Dp, val shapes: IconButtonShapes)

private fun widthOption(width: String): IconButtonWidthOption =
  when (width) {
    "narrow" -> IconButtonWidthOption.Narrow
    "wide" -> IconButtonWidthOption.Wide
    else -> IconButtonWidthOption.Uniform
  }

@Composable
private fun iconButtonSize(props: IconButtonProps): IconButtonSize {
  val option = widthOption(props.width)
  val square = props.shape == "square"
  return when (props.size) {
    "xsmall" -> IconButtonSize(
      IconButtonDefaults.extraSmallContainerSize(option),
      IconButtonDefaults.extraSmallIconSize,
      IconButtonDefaults.shapes(
        shape = if (square) IconButtonDefaults.extraSmallSquareShape else IconButtonDefaults.extraSmallRoundShape,
        pressedShape = IconButtonDefaults.extraSmallPressedShape
      )
    )
    "medium" -> IconButtonSize(
      IconButtonDefaults.mediumContainerSize(option),
      IconButtonDefaults.mediumIconSize,
      IconButtonDefaults.shapes(
        shape = if (square) IconButtonDefaults.mediumSquareShape else IconButtonDefaults.mediumRoundShape,
        pressedShape = IconButtonDefaults.mediumPressedShape
      )
    )
    else -> IconButtonSize(
      IconButtonDefaults.smallContainerSize(option),
      IconButtonDefaults.smallIconSize,
      IconButtonDefaults.shapes(
        shape = if (square) IconButtonDefaults.smallSquareShape else IconButtonDefaults.smallRoundShape,
        pressedShape = IconButtonDefaults.smallPressedShape
      )
    )
  }
}

@Composable
fun FunctionalComposableScope.IconButtonContent(props: IconButtonProps, onPress: () -> Unit) {
  val sized = iconButtonSize(props)
  val modifier = Modifier.size(sized.container).semantics { contentDescription = props.description }
  val enabled = !props.disabled
  val container = props.containerColor.toCompose() ?: ComposeColor.Unspecified
  val content = props.contentColor.toCompose() ?: ComposeColor.Unspecified
  val disabledContainer = props.disabledContainerColor.toCompose() ?: ComposeColor.Unspecified
  val disabledContent = props.disabledContentColor.toCompose() ?: ComposeColor.Unspecified
  val icon: @Composable () -> Unit = {
    if (props.busy) {
      CircularProgressIndicator(
        modifier = Modifier.size(sized.icon),
        color = LocalContentColor.current,
        strokeWidth = SPINNER_STROKE
      )
    } else {
      UriIcon(props.icon, sized.icon, LocalContentColor.current)
    }
  }
  when (props.variant) {
    "filled" -> FilledIconButton(
      onClick = onPress, shapes = sized.shapes, modifier = modifier, enabled = enabled,
      colors = IconButtonDefaults.filledIconButtonColors().copy(containerColor = container, contentColor = content, disabledContainerColor = disabledContainer, disabledContentColor = disabledContent),
      content = icon
    )
    "tonal" -> FilledTonalIconButton(
      onClick = onPress, shapes = sized.shapes, modifier = modifier, enabled = enabled,
      colors = IconButtonDefaults.filledTonalIconButtonColors().copy(containerColor = container, contentColor = content, disabledContainerColor = disabledContainer, disabledContentColor = disabledContent),
      content = icon
    )
    "outlined" -> OutlinedIconButton(
      onClick = onPress, shapes = sized.shapes, modifier = modifier, enabled = enabled,
      colors = IconButtonDefaults.outlinedIconButtonColors().copy(containerColor = container, contentColor = content, disabledContainerColor = disabledContainer, disabledContentColor = disabledContent),
      border = BorderStroke(
        OUTLINE_WIDTH,
        props.borderColor.toCompose()?.takeIf { enabled } ?: MaterialTheme.colorScheme.outlineVariant
      ),
      content = icon
    )
    else -> IconButton(
      onClick = onPress, shapes = sized.shapes, modifier = modifier, enabled = enabled,
      colors = IconButtonDefaults.iconButtonColors().copy(containerColor = container, contentColor = content, disabledContainerColor = disabledContainer, disabledContentColor = disabledContent),
      content = icon
    )
  }
}

/** The outline of an outlined icon button at the XS, S and M sizes (the Expressive tokens' 1 dp). */
private val OUTLINE_WIDTH = 1.dp
