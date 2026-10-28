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
import { useGlyphBox, useIconButtonSide } from "../../primitives/iconSize";
import { NativeHost } from "../../primitives/NativeHost";
import { iosGlass } from "../../controls/native/iosGlass";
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
 * The trigger of a menu: the same Liquid Glass as the kit's secondary
 * buttons (C147): a circle with the glyph, or a capsule with the words and
 * glyph, at the sizes of the icon button and the medium button beside it.
 */
function SwiftMenuTrigger(
  props: r<{ spec: MenuSpec; circle?: readonly ModifierConfig[] }>,
) {
  const theme = useTheme();
  const iconSize = useGlyphBox("iconButton");
  const grown = useIconButtonSide("iconButton");
  const { spec } = props;
  const words = spec.label;
  const glyph = spec.icon === undefined ? undefined : ICONS[spec.icon].ios;
  const ink = foregroundStyle(theme.color.text.primary);
  if (words === undefined) {
    // The kit's own circle grows with its glyph as the icon button beside it does; a row's own material (the composer's)
    // keeps the row's circle.
    const side =
      props.circle === undefined ? grown : theme.size.control.iconButton;
    return (
      <Image
        systemName={glyph ?? ICONS.more.ios}
        modifiers={[
          // The glyph of an icon button beside it: its size and its one standalone weight.
          standaloneFont(iconSize),
          ink,
          frame({ width: side, height: side }),
          // A row's own material for the circle (the composer's glass), or the kit's plain glass.
          ...(props.circle ??
            iosGlass({ outline: "circle", interactive: true })),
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
        ...iosGlass({ outline: "capsule", interactive: true }),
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
 * The system menu (ui.md 6.7) on the kit's glass trigger (§0 R-3, C147): a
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
