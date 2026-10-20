@file:OptIn(ExperimentalMaterial3ExpressiveApi::class)

package computer.telephone.material

import android.graphics.Color
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.width
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ButtonShapes
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color as ComposeColor
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import expo.modules.kotlin.views.ComposeProps
import expo.modules.kotlin.views.FunctionalComposableScope
import expo.modules.kotlin.views.OptimizedComposeProps

/**
 * A Material 3 Expressive button at one of the token sizes, which `@expo/ui` 57's buttons
 * cannot take (they have no size). The colours are the caller's (a destructive button passes
 * the error roles); a colour left out keeps the variant's own.
 */
@OptimizedComposeProps
data class ButtonProps(
  val label: String = "",
  /** "filled", "tonal", "outlined" or "text". */
  val variant: String = "filled",
  /** "xsmall" (32 dp), "small" (40 dp) or "medium" (56 dp). */
  val size: String = "small",
  /** "round" (full corners) or "square" (the size's square corners). */
  val shape: String = "round",
  /** The leading icon, the file a Material Symbol was drawn to; "" for none. */
  val icon: String = "",
  val disabled: Boolean = false,
  val containerColor: Color? = null,
  val contentColor: Color? = null,
  /** The outline of an outlined button. */
  val borderColor: Color? = null
) : ComposeProps

/** The container height of each size, from the Expressive button tokens. */
internal fun buttonHeight(size: String): Dp =
  when (size) {
    "xsmall" -> ButtonDefaults.ExtraSmallContainerHeight
    "medium" -> ButtonDefaults.MediumContainerHeight
    else -> ButtonDefaults.MinHeight
  }

/** The size's resting shape and the shape it morphs to while pressed. */
@Composable
private fun buttonShapes(size: String, shape: String): ButtonShapes {
  val sized = ButtonDefaults.shapesFor(buttonHeight(size))
  if (shape != "square") return sized
  val square = if (size == "medium") MaterialTheme.shapes.large else MaterialTheme.shapes.medium
  return ButtonDefaults.shapes(shape = square, pressedShape = sized.pressedShape)
}

@Composable
private fun RowScope.ButtonLabel(props: ButtonProps, height: Dp) {
  if (props.icon.isNotEmpty()) {
    UriIcon(props.icon, ButtonDefaults.iconSizeFor(height), LocalContentColor.current)
    Spacer(Modifier.width(ButtonDefaults.iconSpacingFor(height)))
  }
  Text(
    text = props.label,
    style = ButtonDefaults.textStyleFor(height),
    maxLines = 1,
    overflow = TextOverflow.Ellipsis
  )
}

@Composable
fun FunctionalComposableScope.ButtonContent(props: ButtonProps, onPress: () -> Unit) {
  val height = buttonHeight(props.size)
  val shapes = buttonShapes(props.size, props.shape)
  val padding = ButtonDefaults.contentPaddingFor(height, props.icon.isNotEmpty(), false)
  val modifier = Modifier.heightIn(min = height)
  val enabled = !props.disabled
  val container = props.containerColor.toCompose() ?: ComposeColor.Unspecified
  val content = props.contentColor.toCompose() ?: ComposeColor.Unspecified
  val label: @Composable RowScope.() -> Unit = { ButtonLabel(props, height) }
  when (props.variant) {
    "tonal" -> FilledTonalButton(
      onClick = onPress, shapes = shapes, modifier = modifier, enabled = enabled,
      colors = ButtonDefaults.filledTonalButtonColors().copy(containerColor = container, contentColor = content),
      contentPadding = padding, content = label
    )
    "outlined" -> {
      val border = ButtonDefaults.outlinedButtonBorder(enabled)
      OutlinedButton(
        onClick = onPress, shapes = shapes, modifier = modifier, enabled = enabled,
        colors = ButtonDefaults.outlinedButtonColors().copy(containerColor = container, contentColor = content),
        border = props.borderColor.toCompose()?.takeIf { enabled }?.let { BorderStroke(border.width, it) } ?: border,
        contentPadding = padding, content = label
      )
    }
    "text" -> TextButton(
      onClick = onPress, shapes = shapes, modifier = modifier, enabled = enabled,
      colors = ButtonDefaults.textButtonColors().copy(containerColor = container, contentColor = content),
      contentPadding = padding, content = label
    )
    else -> androidx.compose.material3.Button(
      onClick = onPress, shapes = shapes, modifier = modifier, enabled = enabled,
      colors = ButtonDefaults.buttonColors().copy(containerColor = container, contentColor = content),
      contentPadding = padding, content = label
    )
  }
}
