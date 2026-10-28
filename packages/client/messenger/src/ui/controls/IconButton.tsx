import { Box } from "@expo/ui/jetpack-compose";
import { Button as SwiftButton, Image, ProgressView } from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  buttonStyle,
  disabled as disabledModifier,
  foregroundStyle,
  frame,
  progressViewStyle,
  tint,
  type ModifierConfig,
} from "@expo/ui/swift-ui/modifiers";
import type { ColorValue } from "react-native";
import {
  IconButtonView,
  type IconButtonViewProps,
} from "../../../modules/material-expressive";
import { NativeHost } from "../primitives/NativeHost";
import type { Layout as Placement } from "../primitives/placement";
import { iosHitArea } from "../primitives/nativeModifiers";
import { ICONS, type IconName } from "../icons";
import { Menu } from "../overlays/Menu";
import { BusyMark } from "./native/busyMark";
import { iosGlass } from "./native/iosGlass";
import { useGlyphBox, useIconButtonSide } from "../primitives/iconSize";
import { standaloneFont } from "../symbols";
import { useLayout } from "../primitives/layout";
import type {
  ActionTone,
  Emphasis,
  Layout,
  MenuItem,
} from "../primitives/vocabulary";
import type { Theme } from "../theme/theme";
import { useTheme } from "../theme/useTheme";
import {
  controlLook,
  disabledColors,
  iosInk,
  materialColors,
  prominentFill,
  useModuleIcon,
  useQuietFill,
  type ControlLook,
  type MaterialColors,
} from "./look";

/**
 * The menu an icon button opens in place of an action (UL-14): the kit's
 * `Menu` with this button as its trigger. `single` marks the picked item.
 */
type IconButtonMenu = {
  items: readonly MenuItem[];
  selection?: "none" | "single";
  onSelect: (key: string) => void;
};

/** What a press does: an action, or a menu (the menu form). */
type IconButtonPress =
  | { onPress: () => void; menu?: never }
  | { menu: IconButtonMenu; onPress?: never };

export type IconButtonProps = IconButtonPress & {
  icon: IconName;
  /** Required: the button shows no words, so this is all a screen reader has. */
  accessibilityLabel: string;
  /**
   * `primary` is filled (Send), in the tinted glass on iOS; `secondary` (the default) is
   * plain Liquid Glass on iOS and tonal on Android, a quiet button with a visible shape (the suggestion's
   * Fill, R3-27); `tertiary` is the glyph alone, for a mark inside a field or a pill.
   */
  emphasis?: Emphasis;
  tone?: ActionTone;
  /** `medium` (the default): a 44 pt circle, 40 dp on Android; `small`: 32 pt or dp. Both keep a 44 pt / 48 dp target. */
  size?: "small" | "medium";
  busy?: boolean;
  disabled?: boolean;
  layout?: Layout;
};

type IconLook = ControlLook & { icon: IconName; small: boolean };

/**
 * iOS: the colour of an icon button's glyph. A tertiary glyph is a quiet
 * mark in a field or a pill, in the secondary grey (the system's clear
 * button), never louder than the secondary beside it (AD0-27).
 */
function iosGlyphInk(theme: r<Theme>, look: r<IconLook>): ColorValue {
  if (look.emphasis === "tertiary" && !look.disabled && look.tone === "default")
    return theme.color.text.secondary;
  return iosInk(theme, look);
}

/**
 * iOS: an icon button's circle (C147, §0 R-3): `side` wide, the theme's size for
 * its size grown with its glyph (`useIconButtonSide`), drawn as Liquid Glass, the
 * accent (or destructive red) tinted for the primary and plain for a secondary,
 * so at both sizes it is a visible circle drawn by the system; disabled, the
 * same glass at rest with its glyph dimmed. A tertiary is the glyph alone.
 */
function iosCircle(
  theme: r<Theme>,
  look: r<IconLook>,
  side: number,
): ModifierConfig[] {
  if (look.emphasis === "tertiary") return [];
  const primary = look.emphasis === "primary" && !look.disabled;
  return [
    frame({ width: side, height: side }),
    ...iosGlass({
      outline: "circle",
      interactive: !look.disabled,
      ...(primary ? { tint: prominentFill(theme, look.tone) } : {}),
    }),
  ];
}

/**
 * The SwiftUI button of an icon button on iOS: a glass circle, tinted with the accent
 * for the primary, or the glyph alone (tertiary) in the secondary grey. It
 * has no host of its own here: alone it gets one from `IosIconButton`.
 */
function SwiftIconButton(props: r<{ look: IconLook }>) {
  const theme = useTheme();
  const { look } = props;
  const ink = iosGlyphInk(theme, look);
  const role = look.small ? "iconButtonSmall" : "iconButton";
  const glyph = useGlyphBox(role);
  const circle = iosCircle(theme, look, useIconButtonSide(role));
  return (
    <SwiftButton
      onPress={look.onPress}
      modifiers={[
        buttonStyle("plain"),
        disabledModifier(look.disabled),
        accessibilityLabel(look.accessibilityLabel),
        ...iosHitArea(theme.size.hit, look.onPress, !look.blocked),
      ]}
    >
      {look.busy ? (
        <ProgressView
          modifiers={[progressViewStyle("circular"), tint(ink), ...circle]}
        />
      ) : (
        <Image
          systemName={ICONS[look.icon].ios}
          modifiers={[
            // The one weight of a symbol on its own, as `Icon` draws it (AD2-4).
            standaloneFont(glyph),
            foregroundStyle(ink),
            ...circle,
          ]}
        />
      )}
    </SwiftButton>
  );
}

/** iOS: the icon button in a host of its own, as wide as its circle. */
function IosIconButton(props: r<{ look: IconLook; layout: Placement }>) {
  return (
    <NativeHost layout={props.layout} matchContents>
      <SwiftIconButton look={props.look} />
    </NativeHost>
  );
}

/** Material's icon button for each emphasis: filled, tonal, and the standard glyph alone. */
const VARIANT: Record<Emphasis, IconButtonViewProps["variant"]> = {
  primary: "filled",
  secondary: "tonal",
  tertiary: "standard",
};

/**
 * The Material colours of an icon button: a standard (tertiary) one keeps its
 * own glyph colour unless it loses something. Disabled, a filled or tonal one
 * draws the kit's one disabled fill itself (AD0-112), a standard one only the
 * disabled glyph.
 */
function androidColors(
  theme: r<Theme>,
  look: r<IconLook>,
  quiet: r<ColorValue>,
): MaterialColors {
  const disabled = disabledColors(theme, look.emphasis === "tertiary");
  if (look.emphasis === "tertiary" && look.tone === "default") return disabled;
  return { ...materialColors(theme, look, quiet), ...disabled };
}

/**
 * The Material icon button in its 48 dp touch target; a busy one draws the
 * loading indicator (K-5) as tall as its glyph's box, over the glyph laid out
 * unseen, in the button's own fill. A disabled filled or tonal one draws the
 * kit's disabled fill itself.
 */
function AndroidIconButton(props: r<{ look: IconLook; layout: Placement }>) {
  const theme = useTheme();
  const { look } = props;
  const role = look.small ? "iconButtonSmall" : "iconButton";
  const icon = useModuleIcon(look.icon, role);
  const glyph = useGlyphBox(role);
  const quiet = useQuietFill(theme);
  const colors = androidColors(theme, look, quiet);
  const button = (
    <IconButtonView
      icon={icon}
      description={look.accessibilityLabel}
      variant={VARIANT[look.emphasis]}
      size={look.small ? "xsmall" : "small"}
      disabled={look.disabled}
      {...colors}
      {...(look.busy ? { contentColor: "transparent" } : {})}
      onButtonPress={look.onPress}
    />
  );
  return (
    <NativeHost
      layout={props.layout}
      size={{ width: theme.size.hit, height: theme.size.hit }}
    >
      {icon === "" ? (
        // Drawn once its symbol is: the touch target keeps its room meanwhile.
        <></>
      ) : look.busy ? (
        <Box contentAlignment="center">
          {button}
          <BusyMark
            ink={glyph}
            color={colors.contentColor ?? theme.color.text.secondary}
          />
        </Box>
      ) : (
        button
      )}
    </NativeHost>
  );
}

/**
 * A button that is a glyph, in the platform's touch target (44 pt, 48 dp)
 * whatever its drawn size: a glass circle on iOS (C147), M3
 * Expressive's icon button on Android. With `menu` in place of `onPress` it
 * opens that menu: the hook-in is the kit's `Menu`, which owns the trigger
 * of every menu (UL-14), so emphasis, size and busy do not apply to it.
 */
export function IconButton(props: r<IconButtonProps>) {
  if (props.menu !== undefined)
    return (
      <Menu
        trigger={{
          kind: "icon",
          icon: props.icon,
          accessibilityLabel: props.accessibilityLabel,
        }}
        {...props.menu}
        {...(props.layout === undefined ? {} : { layout: props.layout })}
      />
    );
  return <PressIconButton {...props} onPress={props.onPress} />;
}

type PressProps = Omit<IconButtonProps, "menu" | "onPress"> & {
  onPress: () => void;
};

/** An icon button's look from its props, resolved once for both platforms' renderers. */
function iconLook(props: r<PressProps>): IconLook {
  return {
    ...controlLook({ ...props, label: props.accessibilityLabel }),
    icon: props.icon,
    small: props.size === "small",
  };
}

/** The icon button of an action. */
function PressIconButton(props: r<PressProps>) {
  const theme = useTheme();
  const layout = useLayout(props.layout);
  const look = iconLook(props);
  return theme.platform === "android" ? (
    <AndroidIconButton look={look} layout={layout} />
  ) : (
    <IosIconButton look={look} layout={layout} />
  );
}
