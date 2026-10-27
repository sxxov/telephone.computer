import {
  Button as SwiftButton,
  HStack,
  Image,
  Menu as SwiftMenu,
  Section,
  Text as SwiftText,
  Toggle,
} from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  buttonStyle,
  disabled as disabledModifier,
  font,
  foregroundStyle,
  frame,
  padding,
  type ModifierConfig,
} from "@expo/ui/swift-ui/modifiers";
import type { ReactElement } from "react";
import type { Layout as Placement } from "../../primitives/placement";
import { useGlyphBox } from "../../primitives/iconSize";
import { NativeHost } from "../../primitives/NativeHost";
import { iosFill } from "../../controls/native/iosFill";
import { labelStyleOf, useQuietFill } from "../../controls/look";
import { ICONS } from "../../icons";
import type { MenuItem } from "../../primitives/vocabulary";
import { standaloneFont, symbolFont } from "../../symbols";
import { nativeFont } from "../../theme/typeStyles";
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
 * The trigger of a menu: the same flat fill as the kit's secondary buttons,
 * the surface's inset tone with no rim or shadow (AD1-1): a circle with the
 * glyph, or a capsule with the words and glyph, at the sizes of the icon
 * button and the medium button beside it.
 */
function SwiftMenuTrigger(
  props: r<{ spec: MenuSpec; circle?: readonly ModifierConfig[] }>,
) {
  const theme = useTheme();
  const iconSize = useGlyphBox("iconButton");
  const fill = useQuietFill(theme);
  const { spec } = props;
  const words = spec.label;
  const glyph = spec.icon === undefined ? undefined : ICONS[spec.icon].ios;
  const ink = foregroundStyle(theme.color.text.primary);
  if (words === undefined) {
    const side = theme.size.control.iconButton;
    return (
      <Image
        systemName={glyph ?? ICONS.more.ios}
        modifiers={[
          // The glyph of an icon button beside it: its size and its one standalone weight.
          standaloneFont(iconSize),
          ink,
          frame({ width: side, height: side }),
          // A row's own material for the circle (the composer's glass), or the kit's flat fill.
          ...(props.circle ?? iosFill(fill, "circle")),
        ]}
      />
    );
  }
  const typeface = font(nativeFont(labelStyleOf("medium", "ios"), "ios"));
  return (
    <HStack
      spacing={theme.spacing[1.5]}
      modifiers={[
        padding({ horizontal: theme.spacing[4] }),
        frame({ minHeight: theme.size.control.button.medium }),
        ...iosFill(fill, "capsule"),
      ]}
    >
      {glyph === undefined ? null : (
        <Image
          systemName={glyph}
          modifiers={[symbolFont(labelStyleOf("medium", "ios")), ink]}
        />
      )}
      <SwiftText modifiers={[typeface, ink]}>{words}</SwiftText>
    </HStack>
  );
}

/**
 * The system menu (ui.md 6.7) on the kit's flat trigger (§0 R-3, AD1-1): a
 * circle with the glyph, or a capsule with the words and glyph. Each group of
 * items is a section, which the system sets apart with a divider. The system
 * places the menu at its trigger and draws its own material and shadow (§0
 * R-9: system menus keep their look). It has no host, so a row that shares
 * one glass container with other SwiftUI parts (the composer's) places it
 * itself; alone it gets one from `IosMenu`. A row may give an icon trigger's
 * circle its own modifiers (`circle`: the composer's Liquid Glass) in place of the flat fill.
 */
export function SwiftMenuPart(
  props: r<{ spec: MenuSpec; circle?: readonly ModifierConfig[] }>,
) {
  const { spec } = props;
  return (
    <SwiftMenu
      label={
        <SwiftMenuTrigger
          spec={spec}
          {...(props.circle === undefined ? {} : { circle: props.circle })}
        />
      }
      modifiers={[
        buttonStyle("plain"),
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
