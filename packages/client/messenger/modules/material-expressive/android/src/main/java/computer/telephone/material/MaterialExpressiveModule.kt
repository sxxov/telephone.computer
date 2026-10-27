package computer.telephone.material

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

/**
 * The key of the menu item that was chosen. The events are not named `onSelect`: React
 * Native already has a bubbling `topSelect`, and a direct event of that name is refused.
 */
class KeyEvent(@Field val key: String = "") : Record

/** A button was pressed. */
class PressEvent : Record

/** A segment of the connected button group was chosen. */
class SegmentEvent(@Field val key: String = "") : Record

/** The leading icon of the search field was pressed. */
class LeadingPressEvent : Record

/** The search field's text, as typed or submitted. */
class QueryEvent(@Field val query: String = "") : Record

/**
 * Material 3 Expressive components that `@expo/ui` 57 does not expose (DR-16, UL-07, UL-07b):
 * the menu, buttons and icon buttons at the Expressive sizes, the pill-shaped filter chip, the
 * connected button group, a 48 dp search field and the (i) with its rich tooltip. Each view is drawn inside `@expo/ui`'s Compose host, which supplies
 * `MaterialExpressiveTheme`, the monochrome scheme and the content colour.
 */
class MaterialExpressiveModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("MaterialExpressive")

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

    View<ChipProps>("ChipView") {
      val onChipPress by Event<PressEvent>()

      Content { props ->
        ChipContent(props) { onChipPress(PressEvent()) }
      }
    }

    View<SegmentedControlProps>("SegmentedControlView") {
      val onSegmentChosen by Event<SegmentEvent>()

      Content { props ->
        SegmentedControlContent(props) { key -> onSegmentChosen(SegmentEvent(key)) }
      }
    }

    View<InfoPopoverProps>("InfoPopoverView") {
      Content { props -> InfoPopoverContent(props) }
    }

    View<SearchFieldProps>("SearchFieldView") {
      val onQueryChange by Event<QueryEvent>()
      val onQuerySubmit by Event<QueryEvent>()
      val onLeadingPress by Event<LeadingPressEvent>()

      Content { props ->
        SearchFieldContent(
          props,
          onChange = { query -> onQueryChange(QueryEvent(query)) },
          onSubmit = { query -> onQuerySubmit(QueryEvent(query)) },
          onLeadingPress = { onLeadingPress(LeadingPressEvent()) }
        )
      }
    }
  }
}
