@file:OptIn(ExperimentalMaterial3Api::class)

package computer.telephone.material

import android.graphics.Color
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.offset
import androidx.compose.material3.Badge
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.PrimaryScrollableTabRow
import androidx.compose.material3.Tab
import androidx.compose.material3.TabRowDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import expo.modules.kotlin.types.OptimizedRecord
import expo.modules.kotlin.views.ComposableScope
import expo.modules.kotlin.views.ComposeProps
import expo.modules.kotlin.views.FunctionalComposableScope
import expo.modules.kotlin.views.OptimizedComposeProps

/** One tab: its key, its label, the unread count as drawn ("" for none) and what TalkBack says. */
@OptimizedRecord
data class TabItem(
  @Field val key: String = "",
  @Field val label: String = "",
  @Field val badge: String = "",
  @Field val description: String = ""
) : Record

@OptimizedComposeProps
data class TabRowProps(
  val tabs: List<TabItem> = emptyList(),
  val selectedKey: String = "",
  val containerColor: Color? = null,
  val selectedColor: Color? = null,
  val unselectedColor: Color? = null,
  val dividerColor: Color? = null,
  val badgeColor: Color? = null,
  val badgeContentColor: Color? = null,
  /** The room before the first tab, in dp: the first label lines up with the screen margin. */
  val edgePadding: Float = 0f
) : ComposeProps

/** The badge sits beside the label, raised to the label's top, as Material places a tab's badge. */
private val BADGE_GAP = 4.dp
private val BADGE_RAISE = (-4).dp

@Composable
private fun TabLabel(tab: TabItem, selected: Boolean, badgeColor: androidx.compose.ui.graphics.Color, badgeContent: androidx.compose.ui.graphics.Color) {
  Row(horizontalArrangement = Arrangement.spacedBy(BADGE_GAP), verticalAlignment = Alignment.CenterVertically) {
    Text(
      text = tab.label,
      style = MaterialTheme.typography.titleSmall,
      fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
      maxLines = 1,
      overflow = TextOverflow.Ellipsis
    )
    if (tab.badge.isNotEmpty()) {
      Badge(modifier = Modifier.offset(y = BADGE_RAISE), containerColor = badgeColor, contentColor = badgeContent) {
        Text(tab.badge)
      }
    }
  }
}

/**
 * Material 3's primary scrollable tab row (ui.md 3.12): the label in titleSmall, the primary
 * indicator under the content of the selected tab, the divider under the row, an unread badge
 * on each tab that has one, and the view's own children (the New Space button) after the last
 * tab, scrolling with them.
 */
@Composable
fun FunctionalComposableScope.TabRowContent(props: TabRowProps, onSelect: (String) -> Unit) {
  val scheme = MaterialTheme.colorScheme
  val index = props.tabs.indexOfFirst { it.key == props.selectedKey }.coerceAtLeast(0)
  val selected = props.selectedColor.toCompose() ?: scheme.primary
  val unselected = props.unselectedColor.toCompose() ?: scheme.onSurfaceVariant
  val badgeColor = props.badgeColor.toCompose() ?: scheme.primary
  val badgeContent = props.badgeContentColor.toCompose() ?: scheme.onPrimary
  PrimaryScrollableTabRow(
    selectedTabIndex = index,
    containerColor = props.containerColor.toCompose() ?: scheme.surface,
    contentColor = selected,
    edgePadding = props.edgePadding.dp,
    minTabWidth = 0.dp,
    indicator = {
      TabRowDefaults.PrimaryIndicator(
        modifier = Modifier.tabIndicatorOffset(index, matchContentSize = true),
        width = Dp.Unspecified,
        color = selected
      )
    },
    divider = { HorizontalDivider(color = props.dividerColor.toCompose() ?: scheme.outlineVariant) }
  ) {
    props.tabs.forEachIndexed { i, tab ->
      Tab(
        selected = i == index,
        onClick = { onSelect(tab.key) },
        modifier = Modifier.semantics { contentDescription = tab.description },
        selectedContentColor = selected,
        unselectedContentColor = unselected,
        text = { TabLabel(tab, i == index, badgeColor, badgeContent) }
      )
    }
    Children(ComposableScope())
  }
}
