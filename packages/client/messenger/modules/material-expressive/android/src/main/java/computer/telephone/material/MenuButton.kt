@file:OptIn(ExperimentalMaterial3ExpressiveApi::class)

package computer.telephone.material

import android.graphics.Color
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.DropdownMenuGroup
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.DropdownMenuPopup
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.MenuDefaults
import androidx.compose.material3.MenuItemShapes
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color as ComposeColor
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import expo.modules.kotlin.types.OptimizedRecord
import expo.modules.kotlin.views.ComposableScope
import expo.modules.kotlin.views.ComposeProps
import expo.modules.kotlin.views.FunctionalComposableScope
import expo.modules.kotlin.views.OptimizedComposeProps

/** One menu item. */
@OptimizedRecord
data class MenuEntry(
  @Field val key: String = "",
  @Field val label: String = "",
  /** The leading icon, the file a Material Symbol was drawn to; "" for none. */
  @Field val icon: String = "",
  /** Left out for an action; true or false for a choice, drawn checked or not. */
  @Field val checked: Boolean? = null,
  /** Drawn in the menu's destructive colour. */
  @Field val destructive: Boolean = false,
  /** Neighbouring items with the same group are one run of the menu; runs are set apart by a divider inside the one container. */
  @Field val group: String = "",
  /** Drawn dimmed, and takes no choice. */
  @Field val disabled: Boolean = false,
  /** An item without an icon keeps the icon's room, so the labels of a menu that picks one line up. */
  @Field val keepsRoom: Boolean = false
) : Record

@OptimizedComposeProps
data class MenuButtonProps(
  val items: List<MenuEntry> = emptyList(),
  /** What TalkBack says for the button: "More actions". */
  val description: String = "",
  /** The trigger's words: a tonal button with these words (and `triggerIcon`) in place of the icon button; "" keeps the icon button. */
  val label: String = "",
  /** The leading icon of a labelled trigger, the file a Material Symbol was drawn to; "" for none. */
  val triggerIcon: String = "",
  val containerColor: Color? = null,
  val contentColor: Color? = null,
  /** The text and icon of a destructive item (the error role). */
  val destructiveColor: Color? = null,
  /** A checked item's container and content. */
  val selectedContainerColor: Color? = null,
  val selectedContentColor: Color? = null,
  /** The mark a checked item shows before its label, the file a Material Symbol was drawn to. */
  val checkIcon: String = ""
) : ComposeProps

/** The room above and below the divider between two runs of a menu. */
private val DIVIDER_ROOM = 2.dp

/** The colours every item of one menu draws with. */
private class MenuColors(
  val content: ComposeColor,
  val destructive: ComposeColor,
  val selectedContainer: ComposeColor,
  val selectedContent: ComposeColor
)

/** Whether the item at `index` starts a run: neighbours with the same group are one run, set apart by a divider. */
internal fun startsRun(items: List<MenuEntry>, index: Int): Boolean =
  index > 0 && items[index - 1].group != items[index].group

@Composable
private fun MenuItem(item: MenuEntry, shapes: MenuItemShapes, colors: MenuColors, checkIcon: String, onChoose: () -> Unit) {
  val tint = if (item.destructive) colors.destructive else colors.content
  val text: @Composable () -> Unit = { Text(item.label, style = MaterialTheme.typography.bodyLarge) }
  val leading: (@Composable () -> Unit)? =
    when {
      item.icon.isNotEmpty() -> ({ UriIcon(item.icon, MenuDefaults.LeadingIconSize, LocalContentColor.current) })
      item.keepsRoom -> ({ Spacer(Modifier.size(MenuDefaults.LeadingIconSize)) })
      else -> null
    }
  val checked = item.checked
  if (checked == null) {
    DropdownMenuItem(
      onClick = onChoose,
      text = text,
      shape = shapes.shape,
      leadingIcon = leading,
      enabled = !item.disabled,
      colors = MenuDefaults.itemColors(textColor = tint, leadingIconColor = tint, trailingIconColor = tint)
    )
    return
  }
  DropdownMenuItem(
    selected = checked,
    onClick = onChoose,
    text = text,
    shapes = shapes,
    leadingIcon = leading,
    enabled = !item.disabled,
    selectedLeadingIcon = { UriIcon(checkIcon, MenuDefaults.LeadingIconSize, LocalContentColor.current) },
    // An unchecked choice sits on its group's container, as an action does.
    colors = MenuDefaults.selectableItemColors(
      containerColor = ComposeColor.Transparent,
      textColor = tint,
      leadingIconColor = tint,
      trailingIconColor = tint,
      selectedContainerColor = colors.selectedContainer,
      selectedTextColor = colors.selectedContent,
      selectedLeadingIconColor = colors.selectedContent,
      selectedTrailingIconColor = colors.selectedContent
    )
  )
}

/**
 * An icon button (its icon is the view's child), or a tonal button with words, that drops
 * Material 3 Expressive's menu (ui.md 1.10): `DropdownMenuPopup`, anchored to the button,
 * which places the menu, animates it in from the button and dismisses it on an outside tap
 * or Back; inside it one
 * `DropdownMenuGroup` (one shape, level 2 shadow) with M3's divider between runs of items, around
 * items whose corners follow their place in the menu (`MenuDefaults.itemShape`), each label in
 * bodyLarge, with its icon, its checked state (Material's selectable item) or the destructive
 * colour when it has one.
 */
@Composable
fun FunctionalComposableScope.MenuButtonContent(props: MenuButtonProps, onSelect: (String) -> Unit) {
  var expanded by remember { mutableStateOf(false) }
  val scheme = MaterialTheme.colorScheme
  val colors = MenuColors(
    content = props.contentColor.toCompose() ?: scheme.onSurface,
    destructive = props.destructiveColor.toCompose() ?: scheme.error,
    selectedContainer = props.selectedContainerColor.toCompose() ?: scheme.tertiaryContainer,
    selectedContent = props.selectedContentColor.toCompose() ?: scheme.onTertiaryContainer
  )
  Box {
    if (props.label.isEmpty()) {
      IconButton(
        onClick = { expanded = true },
        modifier = Modifier.semantics { contentDescription = props.description }
      ) {
        Children(ComposableScope())
      }
    } else {
      ExpressiveButton(
        ButtonLook(
          label = props.label,
          variant = "tonal",
          size = "small",
          icon = props.triggerIcon,
          description = props.description
        )
      ) { expanded = true }
    }
    DropdownMenuPopup(expanded = expanded, onDismissRequest = { expanded = false }) {
      // One container with a divider between runs (AD0-25): a group per run left each group's shadow
      // falling on the next, creased between them and cut short at the edge. The items' corners follow
      // their place in the whole menu, so the container's own corners are the first and last item's.
      DropdownMenuGroup(
        shapes = MenuDefaults.groupShape(0, 1),
        containerColor = props.containerColor.toCompose() ?: MenuDefaults.groupStandardContainerColor
      ) {
        props.items.forEachIndexed { index, item ->
          if (startsRun(props.items, index)) HorizontalDivider(modifier = Modifier.padding(vertical = DIVIDER_ROOM))
          MenuItem(item, MenuDefaults.itemShape(index, props.items.size), colors, props.checkIcon) {
            expanded = false
            onSelect(item.key)
          }
        }
      }
    }
  }
}
