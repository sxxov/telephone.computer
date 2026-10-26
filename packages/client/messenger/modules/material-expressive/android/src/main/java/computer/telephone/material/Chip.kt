package computer.telephone.material

import android.graphics.Color
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color as ComposeColor
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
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
  val selectedContentColor: Color? = null
) : ComposeProps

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
    if (props.icon.isEmpty()) null else ({ UriIcon(props.icon, FilterChipDefaults.IconSize, LocalContentColor.current) })
  FilterChip(
    selected = props.selected,
    onClick = onPress,
    label = {
      Text(
        text = props.label,
        style = MaterialTheme.typography.labelLarge,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis
      )
    },
    modifier = if (props.description.isEmpty()) Modifier else Modifier.semantics { contentDescription = props.description },
    leadingIcon = leading,
    shape = CircleShape,
    colors = colors,
    border = null
  )
}
