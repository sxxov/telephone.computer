@file:OptIn(ExperimentalMaterial3Api::class)

package computer.telephone.material

import android.graphics.Color
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RichTooltip
import androidx.compose.material3.Text
import androidx.compose.material3.TooltipBox
import androidx.compose.material3.TooltipDefaults
import androidx.compose.material3.rememberTooltipState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.PopupPositionProvider
import expo.modules.kotlin.views.ComposeProps
import expo.modules.kotlin.views.FunctionalComposableScope
import expo.modules.kotlin.views.OptimizedComposeProps
import kotlinx.coroutines.launch

/**
 * The (i) beside a status mark and the Material rich tooltip it opens (UL-45, AD1-20): a heading and an
 * explanation on the modal surface. `@expo/ui` 57's tooltip places it above its anchor whenever there is
 * room above the window, which is under the top app bar: the popover covered the bar's back arrow and title.
 * This one is the same `TooltipBox` and `RichTooltip` with a position provider that opens below the anchor
 * when the room above it, the page's content area, is not enough.
 */
@OptimizedComposeProps
data class InfoPopoverProps(
  val title: String = "",
  val body: String = "",
  /** What TalkBack says for the (i): "About sync status". */
  val description: String = "",
  /** The (i), the file a Material Symbol was drawn to. */
  val icon: String = "",
  /** The (i)'s glyph, in dp. */
  val iconSize: Float = 24f,
  val iconColor: Color? = null,
  val containerColor: Color? = null,
  val titleColor: Color? = null,
  val contentColor: Color? = null,
  /** The room at the top of the window that is not the page's: the status bar and the top app bar, in dp. */
  val clearTop: Float = 0f
) : ComposeProps

/** The gap between the popover and its anchor: Material's own. */
private val ANCHOR_SPACING = 4.dp

/**
 * Material's rich tooltip placement (above its anchor, clamped to the window's sides), except that when
 * the popover would reach into the room above `clearTop` px it opens below the anchor, at the same offset
 * along the anchor.
 */
private class BelowWhenCrowded(
  private val material: PopupPositionProvider,
  private val clearTop: Int,
  private val spacing: Int
) : PopupPositionProvider {
  override fun calculatePosition(
    anchorBounds: IntRect,
    windowSize: IntSize,
    layoutDirection: LayoutDirection,
    popupContentSize: IntSize
  ): IntOffset {
    val usual = material.calculatePosition(anchorBounds, windowSize, layoutDirection, popupContentSize)
    val above = usual.y < anchorBounds.top
    return if (above && usual.y < clearTop) IntOffset(usual.x, anchorBounds.bottom + spacing) else usual
  }
}

@Composable
fun FunctionalComposableScope.InfoPopoverContent(props: InfoPopoverProps) {
  val state = rememberTooltipState(isPersistent = true)
  val scope = rememberCoroutineScope()
  val density = LocalDensity.current
  val material = TooltipDefaults.rememberRichTooltipPositionProvider(ANCHOR_SPACING)
  val provider = remember(material, props.clearTop, density) {
    with(density) { BelowWhenCrowded(material, props.clearTop.dp.roundToPx(), ANCHOR_SPACING.roundToPx()) }
  }
  val scheme = MaterialTheme.colorScheme
  val defaults = TooltipDefaults.richTooltipColors()
  TooltipBox(
    positionProvider = provider,
    state = state,
    tooltip = {
      RichTooltip(
        title = { Text(props.title) },
        colors = TooltipDefaults.richTooltipColors(
          containerColor = props.containerColor.toCompose() ?: defaults.containerColor,
          contentColor = props.contentColor.toCompose() ?: defaults.contentColor,
          titleContentColor = props.titleColor.toCompose() ?: defaults.titleContentColor,
          actionContentColor = defaults.actionContentColor
        )
      ) { Text(props.body) }
    }
  ) {
    IconButton(
      onClick = { scope.launch { state.show() } },
      modifier = Modifier.semantics { contentDescription = props.description }
    ) {
      UriIcon(props.icon, props.iconSize.dp, props.iconColor.toCompose() ?: scheme.onSurfaceVariant)
    }
  }
}
