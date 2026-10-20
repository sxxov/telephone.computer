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

/** A button was pressed. */
class PressEvent : Record

/** The search field's text, as typed or submitted. */
class QueryEvent(@Field val query: String = "") : Record

/**
 * Material 3 Expressive components that `@expo/ui` 57 does not expose (DR-16, UL-07): the tab
 * row, the menu, buttons and icon buttons at the Expressive sizes, and a 48 dp search field. Each view is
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

    View<ButtonProps>("ButtonView") {
      val onButtonPress by Event<PressEvent>()

      Content { props ->
        ButtonContent(props) { onButtonPress(PressEvent()) }
      }
    }

    View<IconButtonProps>("IconButtonView") {
      val onButtonPress by Event<PressEvent>()

      Content { props ->
        IconButtonContent(props) { onButtonPress(PressEvent()) }
      }
    }

    View<SearchFieldProps>("SearchFieldView") {
      val onQueryChange by Event<QueryEvent>()
      val onQuerySubmit by Event<QueryEvent>()

      Content { props ->
        SearchFieldContent(
          props,
          onChange = { query -> onQueryChange(QueryEvent(query)) },
          onSubmit = { query -> onQuerySubmit(QueryEvent(query)) }
        )
      }
    }
  }
}
