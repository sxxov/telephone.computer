import { Icon as ComposeIcon } from "@expo/ui/jetpack-compose";
import { MenuButtonView } from "../../../../modules/material-expressive";
import type { Layout as Placement } from "../../components/layout";
import { androidColor } from "../../components/nativeModifiers";
import { NativeHost } from "../../components/NativeHost";
import { symbolFile } from "../../controls/look";
import type { IconName } from "../../icons";
import type { MenuItem } from "../../primitives/vocabulary";
import { useBarSymbols } from "../../shell/BarButton";
import { BAR_SYMBOL_SIZE } from "../../symbols";
import { useTheme } from "../../theme/useTheme";
import {
  disabledKeys,
  menuGlyphs,
  nativeMenuItem,
  type MenuSpec,
} from "./menuItems";

/**
 * The trigger's glyph on Android. The module's trigger is Material's icon
 * button, so a trigger with words shows its glyph (the label is what
 * TalkBack says), or the drop-down arrow without one; a trigger with words
 * waits for the module's labelled button (UL-07b).
 */
function triggerGlyph(spec: r<MenuSpec>): IconName {
  return spec.icon ?? (spec.label === undefined ? "more" : "down");
}

/**
 * Android: M3 Expressive's menu from the app's Material module (§5.4), the
 * one Android menu: Compose's `DropdownMenuPopup` anchored to its icon
 * button, which places the menu, grows it from the button and closes it on
 * an outside tap or Back; a `DropdownMenuGroup` per group, with Material's
 * own level 2 shadow drawn inside the popup's window, so nothing clips it
 * (R3-32); items with their glyphs, the picked choice in the selected state
 * with its check, destructive items in the error colour. The menu is a
 * modal surface. `hosted: false` draws it in a Compose host that is there
 * already (the top app bar's).
 */
export function AndroidMenu(
  props: r<{ spec: MenuSpec; layout: Placement; hosted: boolean }>,
) {
  const theme = useTheme();
  const { color } = theme;
  const { spec } = props;
  const trigger = triggerGlyph(spec);
  const symbols = useBarSymbols([trigger, ...menuGlyphs(spec.items)]);
  const glyph = symbols(trigger);
  if (glyph === null) return null;
  const disabled = disabledKeys(spec.items);
  const menu = (
    <MenuButtonView
      items={spec.items.map((item: r<MenuItem>) =>
        nativeMenuItem(item, symbols, spec.choice),
      )}
      description={spec.accessibilityLabel}
      containerColor={color.surface.modal.base}
      contentColor={color.text.primary}
      destructiveColor={color.status.destructive}
      selectedContainerColor={color.state.selected}
      selectedContentColor={color.text.primary}
      // Always a string: the view's check is not nullable, and "" draws none.
      checkIcon={symbolFile(symbols("check"))}
      onItemChosen={(event) => {
        const { key } = event.nativeEvent;
        if (!disabled.has(key)) spec.onSelect(key);
      }}
    >
      <ComposeIcon
        source={glyph}
        size={BAR_SYMBOL_SIZE}
        tint={androidColor(color.text.primary)}
      />
    </MenuButtonView>
  );
  if (!props.hosted) return menu;
  return (
    <NativeHost
      layout={props.layout}
      size={{ width: theme.size.hit, height: theme.size.hit }}
    >
      {menu}
    </NativeHost>
  );
}
