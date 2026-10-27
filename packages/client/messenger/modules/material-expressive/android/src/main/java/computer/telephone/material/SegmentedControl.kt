@file:OptIn(ExperimentalMaterial3ExpressiveApi::class)

package computer.telephone.material

import android.graphics.Color
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.ButtonGroupDefaults
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.Text
import androidx.compose.material3.ToggleButton
import androidx.compose.material3.ToggleButtonDefaults
import androidx.compose.material3.ToggleButtonShapes
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color as ComposeColor
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import expo.modules.kotlin.types.OptimizedRecord
import expo.modules.kotlin.views.ComposeProps
import expo.modules.kotlin.views.FunctionalComposableScope
import expo.modules.kotlin.views.OptimizedComposeProps

/** One choice of the group. */
@OptimizedRecord
data class SegmentEntry(
  @Field val key: String = "",
  @Field val label: String = ""
) : Record

/**
 * Material 3 Expressive's connected button group of toggle buttons (AD1-4): the choices side by
 * side sharing the width, the outer ends of the group full in every state, the inner corners
 * small, and the chosen button full all round, so choosing one rounds it further and never less.
 * `@expo/ui` 57's toggle button takes no shapes, and its default checked shape is a square corner.
 */
@OptimizedComposeProps
data class SegmentedControlProps(
  val segments: List<SegmentEntry> = emptyList(),
  /** The key of the chosen segment. */
  val selected: String = "",
  /** What TalkBack says for the group: "Billing period". */
  val description: String = "",
  val containerColor: Color? = null,
  val contentColor: Color? = null,
  val selectedContainerColor: Color? = null,
  val selectedContentColor: Color? = null
) : ComposeProps

/** The connected shapes of the segment at an index: leading, middle or trailing; a lone segment keeps the default. */
@Composable
private fun shapesAt(index: Int, count: Int): ToggleButtonShapes =
  when {
    count < 2 -> ToggleButtonDefaults.shapes()
    index == 0 -> ButtonGroupDefaults.connectedLeadingButtonShapes()
    index == count - 1 -> ButtonGroupDefaults.connectedTrailingButtonShapes()
    else -> ButtonGroupDefaults.connectedMiddleButtonShapes()
  }

@Composable
fun FunctionalComposableScope.SegmentedControlContent(props: SegmentedControlProps, onChoose: (String) -> Unit) {
  val colors = ToggleButtonDefaults.toggleButtonColors(
    containerColor = props.containerColor.toCompose() ?: ComposeColor.Unspecified,
    contentColor = props.contentColor.toCompose() ?: ComposeColor.Unspecified,
    checkedContainerColor = props.selectedContainerColor.toCompose() ?: ComposeColor.Unspecified,
    checkedContentColor = props.selectedContentColor.toCompose() ?: ComposeColor.Unspecified
  )
  Row(
    modifier = Modifier.fillMaxWidth().semantics { contentDescription = props.description },
    horizontalArrangement = Arrangement.spacedBy(ButtonGroupDefaults.ConnectedSpaceBetween)
  ) {
    props.segments.forEachIndexed { index, segment ->
      ToggleButton(
        checked = segment.key == props.selected,
        onCheckedChange = { onChoose(segment.key) },
        modifier = Modifier.weight(1f),
        shapes = shapesAt(index, props.segments.size),
        colors = colors
      ) {
        Text(text = segment.label, maxLines = 1, overflow = TextOverflow.Ellipsis)
      }
    }
  }
}
