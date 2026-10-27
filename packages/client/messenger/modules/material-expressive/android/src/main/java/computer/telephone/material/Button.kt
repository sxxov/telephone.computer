@file:OptIn(ExperimentalMaterial3ExpressiveApi::class)

package computer.telephone.material

import android.graphics.Color
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material3.ButtonColors
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ButtonShapes
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color as ComposeColor
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import expo.modules.kotlin.views.ComposeProps
import expo.modules.kotlin.views.FunctionalComposableScope
import expo.modules.kotlin.views.OptimizedComposeProps

/**
 * A Material 3 Expressive button at one of the token sizes, which `@expo/ui` 57's buttons
 * cannot take (they have no size). The colours are the caller's (a destructive button passes
 * the error roles); a colour left out keeps the variant's own. It can span its room, show a
 * spinner for a running action, and say its own words to TalkBack.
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
  /** As wide as the room it is given (a bottom action), not as wide as its label. */
  val fillWidth: Boolean = false,
  /** Its action runs: a spinner takes the place of the label and icon, and the button keeps its width and colours. */
  val busy: Boolean = false,
  /** What TalkBack says where it differs from the label; "" says the label. */
  val description: String = "",
  val containerColor: Color? = null,
  val contentColor: Color? = null,
  /** The fill and the words of the button while it is disabled: the app's one disabled look, whatever the variant (AD0-112). */
  val disabledContainerColor: Color? = null,
  val disabledContentColor: Color? = null,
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

/** What a button draws: the props resolved once, shared by the view and the menu's labelled trigger. */
internal class ButtonLook(
  val label: String,
  val variant: String,
  val size: String,
  val shape: String = "round",
  val icon: String = "",
  val enabled: Boolean = true,
  val fillWidth: Boolean = false,
  val busy: Boolean = false,
  val description: String = "",
  val container: ComposeColor = ComposeColor.Unspecified,
  val content: ComposeColor = ComposeColor.Unspecified,
  val disabledContainer: ComposeColor = ComposeColor.Unspecified,
  val disabledContent: ComposeColor = ComposeColor.Unspecified,
  val border: ComposeColor? = null
)

/**
 * The room between a button's icon and its words (AD0-19): 4 dp for every size. The symbol's
 * drawn glyph keeps about 4 dp of its own room inside its box, so the words stand 8 dp from the
 * glyph the eye sees, as the XS button draws it; the sizes' own 8 dp read as 12.
 */
internal val ICON_GAP = 4.dp

/** The spinner's line width at a button's icon size: Material's 4 dp line is too heavy at 18 to 24 dp. */
internal val SPINNER_STROKE = 2.dp

/** The words and icon, or the spinner of a running action, which the unseen words keep the button's width for. */
@Composable
private fun RowScope.ButtonLabel(look: ButtonLook, height: Dp) {
  val words: @Composable RowScope.() -> Unit = {
    if (look.icon.isNotEmpty()) {
      UriIcon(look.icon, ButtonDefaults.iconSizeFor(height), LocalContentColor.current)
      Spacer(Modifier.width(ICON_GAP))
    }
    Text(
      text = look.label,
      style = ButtonDefaults.textStyleFor(height),
      maxLines = 1,
      overflow = TextOverflow.Ellipsis
    )
  }
  if (!look.busy) {
    words()
    return
  }
  Box(contentAlignment = Alignment.Center) {
    Row(modifier = Modifier.alpha(0f), verticalAlignment = Alignment.CenterVertically, content = words)
    CircularProgressIndicator(
      modifier = Modifier.size(ButtonDefaults.iconSizeFor(height)),
      color = LocalContentColor.current,
      strokeWidth = SPINNER_STROKE
    )
  }
}

/** The variant's colours with the look's own where it sets one: enabled, and the one disabled look (AD0-112). */
private fun ButtonColors.inLook(look: ButtonLook): ButtonColors =
  copy(
    containerColor = look.container,
    contentColor = look.content,
    disabledContainerColor = look.disabledContainer,
    disabledContentColor = look.disabledContent
  )

/** The button of one look: its variant at its size, with the size's padding, label style and pressed-shape morph. */
@Composable
internal fun ExpressiveButton(look: ButtonLook, onPress: () -> Unit) {
  val height = buttonHeight(look.size)
  val shapes = buttonShapes(look.size, look.shape)
  val padding = ButtonDefaults.contentPaddingFor(height, look.icon.isNotEmpty(), false)
  val sized = Modifier.heightIn(min = height).then(if (look.fillWidth) Modifier.fillMaxWidth() else Modifier)
  val modifier = if (look.description.isEmpty()) sized else sized.semantics { contentDescription = look.description }
  val enabled = look.enabled
  val label: @Composable RowScope.() -> Unit = { ButtonLabel(look, height) }
  when (look.variant) {
    "tonal" -> FilledTonalButton(
      onClick = onPress, shapes = shapes, modifier = modifier, enabled = enabled,
      colors = ButtonDefaults.filledTonalButtonColors().inLook(look),
      contentPadding = padding, content = label
    )
    "outlined" -> {
      val border = ButtonDefaults.outlinedButtonBorder(enabled)
      OutlinedButton(
        onClick = onPress, shapes = shapes, modifier = modifier, enabled = enabled,
        colors = ButtonDefaults.outlinedButtonColors().inLook(look),
        border = look.border?.takeIf { enabled }?.let { BorderStroke(border.width, it) } ?: border,
        contentPadding = padding, content = label
      )
    }
    "text" -> TextButton(
      onClick = onPress, shapes = shapes, modifier = modifier, enabled = enabled,
      colors = ButtonDefaults.textButtonColors().inLook(look),
      contentPadding = padding, content = label
    )
    else -> androidx.compose.material3.Button(
      onClick = onPress, shapes = shapes, modifier = modifier, enabled = enabled,
      colors = ButtonDefaults.buttonColors().inLook(look),
      contentPadding = padding, content = label
    )
  }
}

@Composable
fun FunctionalComposableScope.ButtonContent(props: ButtonProps, onPress: () -> Unit) {
  val look = ButtonLook(
    label = props.label,
    variant = props.variant,
    size = props.size,
    shape = props.shape,
    icon = props.icon,
    enabled = !props.disabled,
    fillWidth = props.fillWidth,
    busy = props.busy,
    description = props.description,
    container = props.containerColor.toCompose() ?: ComposeColor.Unspecified,
    content = props.contentColor.toCompose() ?: ComposeColor.Unspecified,
    disabledContainer = props.disabledContainerColor.toCompose() ?: ComposeColor.Unspecified,
    disabledContent = props.disabledContentColor.toCompose() ?: ComposeColor.Unspecified,
    border = props.borderColor.toCompose()
  )
  ExpressiveButton(look, onPress)
}
