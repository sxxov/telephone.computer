package computer.telephone.material

import android.graphics.Color
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color as ComposeColor
import androidx.compose.ui.layout.layout
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import expo.modules.kotlin.views.ComposeProps
import expo.modules.kotlin.views.FunctionalComposableScope
import expo.modules.kotlin.views.OptimizedComposeProps

/**
 * A Material 3 filter chip as the app's pill bar draws it (§0 R-7, UL-07b): the full (pill)
 * shape, and no outline, so an unchosen filter is a quiet fill and the chosen one the
 * accent. `@expo/ui` 57's filter chip keeps Material's 8 dp corners and its outline.
 */
@OptimizedComposeProps
data class ChipProps(
  val label: String = "",
  /** A count after the label, in a slot of its own and a quieter tone than the name (AD0-38); "" for none. */
  val count: String = "",
  /** The leading icon, the file a Material Symbol was drawn to; "" for none. */
  val icon: String = "",
  val selected: Boolean = false,
  /** What TalkBack says where it differs from the label; "" says the label. */
  val description: String = "",
  /** The fill, and the words and icon, of an unchosen chip. */
  val containerColor: Color? = null,
  val contentColor: Color? = null,
  /** The fill, and the words and icon, of the chosen chip. */
  val selectedContainerColor: Color? = null,
  val selectedContentColor: Color? = null,
  /** The count's tone: the caller picks it for the chip's state, quieter than the words. */
  val countColor: Color? = null
) : ComposeProps

/**
 * What a chip's icon gives back of the 8 dp Material puts between it and the words (AD0-19): the
 * drawn glyph keeps room of its own inside its box, so the words stood about 10 dp from the
 * glyph the eye sees, where a button's stand 8.
 */
private val ICON_TRIM = 2.dp

/** The gap between a chip's label and its count: the chip's own icon-to-label gap. */
private val COUNT_GAP = 4.dp

/** The words and, in a slot of its own after them, the count in its own tone. */
@Composable
private fun ChipWords(props: ChipProps) {
  val style = MaterialTheme.typography.labelLarge
  if (props.count.isEmpty()) {
    Text(text = props.label, style = style, maxLines = 1, overflow = TextOverflow.Ellipsis)
    return
  }
  val tone = props.countColor.toCompose() ?: ComposeColor.Unspecified
  Row(horizontalArrangement = Arrangement.spacedBy(COUNT_GAP), verticalAlignment = Alignment.CenterVertically) {
    Text(
      text = props.label,
      style = style,
      maxLines = 1,
      overflow = TextOverflow.Ellipsis,
      modifier = Modifier.weight(1f, fill = false)
    )
    Text(text = props.count, style = style, color = tone, maxLines = 1)
  }
}

@Composable
fun FunctionalComposableScope.ChipContent(props: ChipProps, onPress: () -> Unit) {
  val content = props.contentColor.toCompose() ?: ComposeColor.Unspecified
  val selectedContent = props.selectedContentColor.toCompose() ?: ComposeColor.Unspecified
  val colors = FilterChipDefaults.filterChipColors(
    containerColor = props.containerColor.toCompose() ?: ComposeColor.Unspecified,
    labelColor = content,
    iconColor = content,
    selectedContainerColor = props.selectedContainerColor.toCompose() ?: ComposeColor.Unspecified,
    selectedLabelColor = selectedContent,
    selectedLeadingIconColor = selectedContent
  )
  val leading: (@Composable () -> Unit)? =
    if (props.icon.isEmpty()) null else ({
      Box(
        Modifier.layout { measurable, constraints ->
          val placeable = measurable.measure(constraints)
          layout(placeable.width - ICON_TRIM.roundToPx(), placeable.height) { placeable.place(0, 0) }
        }
      ) { UriIcon(props.icon, FilterChipDefaults.IconSize, LocalContentColor.current) }
    })
  FilterChip(
    selected = props.selected,
    onClick = onPress,
    label = { ChipWords(props) },
    modifier = if (props.description.isEmpty()) Modifier else Modifier.semantics { contentDescription = props.description },
    leadingIcon = leading,
    shape = CircleShape,
    colors = colors,
    border = null
  )
}
