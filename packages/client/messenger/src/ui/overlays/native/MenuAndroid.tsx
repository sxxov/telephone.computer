import { Icon as ComposeIcon } from "@expo/ui/jetpack-compose";
import { MenuButtonView } from "../../../../modules/material-expressive";
import type { Layout as Placement } from "../../primitives/placement";
import { androidColor } from "../../primitives/nativeModifiers";
import { NativeHost } from "../../primitives/NativeHost";
import { symbolFile } from "../../controls/look";
import type { IconName } from "../../icons";
import type { MenuItem } from "../../primitives/vocabulary";
import { useBarSymbols } from "../../controls/native/barButtons";
import { useTheme } from "../../theme/useTheme";
import {
  menuGlyphs,
  menuLeads,
  nativeMenuItem,
  type MenuSpec,
} from "./menuItems";

/** The trigger's glyph: its own, else the overflow dots of an icon button. A trigger with words has the glyph it was given, or none. */
function triggerGlyph(spec: r<MenuSpec>): IconName | undefined {
  if (spec.icon !== undefined) return spec.icon;
  return spec.label === undefined ? "more" : undefined;
}

/**
 * Android: M3 Expressive's menu from the app's Material module (§5.4), the
 * one Android menu: Compose's `DropdownMenuPopup` anchored to its icon
 * button, which places the menu, grows it from the button and closes it on
 * an outside tap or Back; one `DropdownMenuGroup` with M3's divider between
 * runs of items (AD0-25), with Material's own level 2 shadow drawn inside the
 * popup's window, so nothing clips it and no group's shadow falls on the next
 * (R3-32); items with their glyphs, the picked choice in the selected state
 * with its check, destructive items in the error colour, disabled items
 * dimmed. The trigger is an icon button, or a tonal button with the words and
 * glyph of a labelled trigger. The menu is a modal surface. `hosted: false`
 * draws it in a Compose host that is there already (the top app bar's).
 */
export function AndroidMenu(
  props: r<{ spec: MenuSpec; layout: Placement; hosted: boolean }>,
) {
  const theme = useTheme();
  const { color } = theme;
  const { spec } = props;
  const trigger = triggerGlyph(spec);
  const symbols = useBarSymbols([
    ...(trigger === undefined ? [] : [trigger]),
    ...menuGlyphs(spec.items),
  ]);
  const glyph = trigger === undefined ? null : symbols(trigger);
  const labelled = spec.label !== undefined;
  const leads = menuLeads(spec.items, spec.choice);
  // Drawn once the trigger's glyph is, as the bar's other buttons are; a labelled trigger without a glyph has none to wait for.
  if (!labelled && glyph === null) return null;
  const menu = (
    <MenuButtonView
      items={spec.items.map((item: r<MenuItem>) =>
        nativeMenuItem(item, symbols, spec.choice, leads),
      )}
      description={spec.accessibilityLabel}
      {...(spec.label === undefined
        ? {}
        : { label: spec.label, triggerIcon: symbolFile(glyph) })}
      containerColor={color.surface.modal.base}
      contentColor={color.text.primary}
      destructiveColor={color.status.destructive}
      selectedContainerColor={color.state.selected}
      selectedContentColor={color.text.primary}
      // Always a string: the view's check is not nullable, and "" draws none.
      checkIcon={symbolFile(symbols("check"))}
      onItemChosen={(event) => spec.onSelect(event.nativeEvent.key)}
    >
      {glyph === null || labelled ? null : (
        <ComposeIcon
          source={glyph}
          size={symbols.size}
          tint={androidColor(color.text.primary)}
        />
      )}
    </MenuButtonView>
  );
  if (!props.hosted) return menu;
  return (
    <NativeHost
      layout={props.layout}
      {...(labelled
        ? { minHeight: theme.size.hit, matchContents: { horizontal: true } }
        : { size: { width: theme.size.hit, height: theme.size.hit } })}
    >
      {menu}
    </NativeHost>
  );
}
