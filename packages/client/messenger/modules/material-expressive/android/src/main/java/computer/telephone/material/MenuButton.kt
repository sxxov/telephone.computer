@file:OptIn(ExperimentalMaterial3ExpressiveApi::class)

package computer.telephone.material

import android.graphics.Color
import androidx.compose.foundation.layout.Box
import androidx.compose.material3.DropdownMenuGroup
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.DropdownMenuPopup
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.MenuDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import expo.modules.kotlin.types.OptimizedRecord
import expo.modules.kotlin.views.ComposableScope
import expo.modules.kotlin.views.ComposeProps
import expo.modules.kotlin.views.FunctionalComposableScope
import expo.modules.kotlin.views.OptimizedComposeProps

/** One menu item: its key and its label. */
@OptimizedRecord
data class MenuEntry(
  @Field val key: String = "",
  @Field val label: String = ""
) : Record

@OptimizedComposeProps
data class MenuButtonProps(
  val items: List<MenuEntry> = emptyList(),
  /** What TalkBack says for the button: "More actions". */
  val description: String = "",
  val containerColor: Color? = null,
  val contentColor: Color? = null
) : ComposeProps

/**
 * An icon button (its icon is the view's child) that drops Material 3 Expressive's menu
 * (ui.md 1.10): `DropdownMenuPopup`, anchored to the button, which places the menu, animates
 * it in from the button and dismisses it on an outside tap or Back; inside it one
 * `DropdownMenuGroup` with the group shape and level 2 shadow, around items whose corners
 * follow their place in the group (`MenuDefaults.itemShape`), each label in bodyLarge.
 */
@Composable
fun FunctionalComposableScope.MenuButtonContent(props: MenuButtonProps, onSelect: (String) -> Unit) {
  var expanded by remember { mutableStateOf(false) }
  val content = props.contentColor.toCompose() ?: MaterialTheme.colorScheme.onSurface
  val count = props.items.size
  Box {
    IconButton(
      onClick = { expanded = true },
      modifier = Modifier.semantics { contentDescription = props.description }
    ) {
      Children(ComposableScope())
    }
    DropdownMenuPopup(expanded = expanded, onDismissRequest = { expanded = false }) {
      DropdownMenuGroup(
        shapes = MenuDefaults.groupShape(0, 1),
        containerColor = props.containerColor.toCompose() ?: MenuDefaults.groupStandardContainerColor
      ) {
        props.items.forEachIndexed { index, item ->
          DropdownMenuItem(
            onClick = {
              expanded = false
              onSelect(item.key)
            },
            text = { Text(item.label, style = MaterialTheme.typography.bodyLarge) },
            shape = MenuDefaults.itemShape(index, count).shape,
            colors = MenuDefaults.itemColors(textColor = content)
          )
        }
      }
    }
  }
}
