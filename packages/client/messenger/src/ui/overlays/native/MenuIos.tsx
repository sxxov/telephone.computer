import {
  Button as SwiftButton,
  Image,
  Menu as SwiftMenu,
  Section,
  Toggle,
} from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  buttonBorderShape,
  buttonStyle,
  controlSize,
  disabled as disabledModifier,
  font,
  foregroundStyle,
} from "@expo/ui/swift-ui/modifiers";
import type { ReactElement } from "react";
import type { Layout as Placement } from "../../primitives/placement";
import { useGlyphBox } from "../../primitives/iconSize";
import { NativeHost } from "../../primitives/NativeHost";
import { ICONS } from "../../icons";
import type { MenuItem } from "../../primitives/vocabulary";
import { useTheme } from "../../theme/useTheme";
import { menuRuns, type MenuRun, type MenuSpec } from "./menuItems";

/**
 * One item as the system menu draws it: a choice is a toggle, which the
 * system marks with its checkmark when on (ui.md 6.7: never a custom glyph);
 * an action is a button, in the destructive role when it loses something.
 * Each carries its SF Symbol at the leading side.
 */
function itemOf(item: r<MenuItem>, spec: r<MenuSpec>): ReactElement {
  const symbol =
    item.icon === undefined ? {} : { systemImage: ICONS[item.icon].ios };
  const blocked = [disabledModifier(item.disabled === true)];
  if (spec.choice || item.selected !== undefined)
    return (
      <Toggle
        key={item.key}
        label={item.label}
        {...symbol}
        isOn={item.selected === true}
        onIsOnChange={() => spec.onSelect(item.key)}
        modifiers={blocked}
      />
    );
  return (
    <SwiftButton
      key={item.key}
      label={item.label}
      {...symbol}
      {...(item.tone === "destructive" ? { role: "destructive" as const } : {})}
      onPress={() => spec.onSelect(item.key)}
      modifiers={blocked}
    />
  );
}

/**
 * The system menu (ui.md 6.7) on a Liquid Glass trigger (§0 R-3): a circle
 * with the glyph, or a capsule with the words and glyph. Each group of items
 * is a section, which the system sets apart with a divider. The system places
 * the menu at its trigger and draws its own material and shadow (§0 R-9:
 * system menus keep their look). It has no host, so a row that shares one
 * glass container with other SwiftUI parts (the composer's) places it itself;
 * alone it gets one from `IosMenu`.
 */
export function SwiftMenuPart(props: r<{ spec: MenuSpec }>) {
  const theme = useTheme();
  const iconSize = useGlyphBox("iconButton");
  const { spec } = props;
  const words = spec.label;
  const glyph = spec.icon === undefined ? undefined : ICONS[spec.icon].ios;
  const label =
    words !== undefined ? (
      words
    ) : (
      <Image
        systemName={glyph ?? ICONS.more.ios}
        modifiers={[
          // The glyph of an icon button beside it: its size and semibold weight.
          font({ size: iconSize, weight: "semibold" }),
          foregroundStyle(theme.color.text.primary),
        ]}
      />
    );
  return (
    <SwiftMenu
      label={label}
      {...(words !== undefined && glyph !== undefined
        ? { systemImage: glyph }
        : {})}
      modifiers={[
        buttonStyle("glass"),
        buttonBorderShape(words === undefined ? "circle" : "capsule"),
        controlSize("regular"),
        accessibilityLabel(spec.accessibilityLabel),
      ]}
    >
      {menuRuns(spec.items).map((run: r<MenuRun>, index: number) =>
        run.group === undefined ? (
          run.items.map((item: r<MenuItem>) => itemOf(item, spec))
        ) : (
          <Section key={`${run.group}-${String(index)}`}>
            {run.items.map((item: r<MenuItem>) => itemOf(item, spec))}
          </Section>
        ),
      )}
    </SwiftMenu>
  );
}

/** iOS: the menu in a host of its own, as wide as its trigger. */
export function IosMenu(props: r<{ spec: MenuSpec; layout: Placement }>) {
  return (
    <NativeHost layout={props.layout} matchContents>
      <SwiftMenuPart spec={props.spec} />
    </NativeHost>
  );
}
