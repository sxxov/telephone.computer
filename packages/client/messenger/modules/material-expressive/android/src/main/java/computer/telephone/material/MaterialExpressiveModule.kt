package computer.telephone.material

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

/**
 * The key of the tab or menu item that was chosen. The events are not named `onSelect`: React
 * Native already has a bubbling `topSelect`, and a direct event of that name is refused.
 */
class KeyEvent(@Field val key: String = "") : Record

/**
 * Material 3 Expressive components that `@expo/ui` 57 does not expose (DR-16). Each view is
 * drawn inside `@expo/ui`'s Compose host, which supplies `MaterialExpressiveTheme`, the
 * monochrome scheme and the content colour.
 */
class MaterialExpressiveModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("MaterialExpressive")

    View<TabRowProps>("TabRowView") {
      val onTabChosen by Event<KeyEvent>()

      Content { props ->
        TabRowContent(props) { key -> onTabChosen(KeyEvent(key)) }
      }
    }

    View<MenuButtonProps>("MenuButtonView") {
      val onItemChosen by Event<KeyEvent>()

      Content { props ->
        MenuButtonContent(props) { key -> onItemChosen(KeyEvent(key)) }
      }
    }
  }
}
