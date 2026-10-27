import { Box } from "@expo/ui/jetpack-compose";
import {
  background as composeBackground,
  clip,
  matchParentSize,
  padding as composePadding,
} from "@expo/ui/jetpack-compose/modifiers";
import { Button as SwiftButton, Image, ProgressView } from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  buttonStyle,
  disabled as disabledModifier,
  font,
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
import { hitSlopFor } from "../primitives/hit";
import { NativeHost } from "../primitives/NativeHost";
import type { Layout as Placement } from "../primitives/placement";
import { iosHitArea } from "../primitives/nativeModifiers";
import { ICONS, type IconName } from "../icons";
import { Menu } from "../overlays/Menu";
import { iosDisabledFill, iosFill } from "./native/iosFill";
import { useGlyphBox } from "../primitives/iconSize";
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
  iosInk,
  materialColors,
  prominentFill,
  useDisabledFills,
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
   * `primary` is filled (Send); `secondary` (the default) is glass on iOS and
   * tonal on Android, a quiet button with a visible fill (the suggestion's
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
 * iOS: an icon button's circle (AD0-3, AD0-10, AD0-28): the theme's size for
 * its size, filled with the accent (the primary) or the surface's inset fill
 * (a secondary) over Liquid Glass (§0 R-3), so at both sizes it is a visible
 * filled circle with no grey rim; disabled, the disabled fill over the
 * surface's colour with no glass. A tertiary is the glyph alone.
 */
function iosCircle(
  theme: r<Theme>,
  look: r<IconLook>,
  colors: r<{ quiet: ColorValue; fills: readonly ColorValue[] }>,
): ModifierConfig[] {
  if (look.emphasis === "tertiary") return [];
  const side = look.small
    ? theme.size.control.iconButtonSmall
    : theme.size.control.iconButton;
  const fill = look.disabled
    ? iosDisabledFill(colors.fills, "circle")
    : iosFill(
        look.emphasis === "primary"
          ? prominentFill(theme, look.tone)
          : colors.quiet,
        "circle",
        true,
      );
  return [frame({ width: side, height: side }), ...fill];
}

/**
 * The SwiftUI button of an icon button on iOS: a filled glass circle in the
 * accent or the quiet fill, or the glyph alone (tertiary) in the secondary
 * grey. It has no host, so a row that shares one glass container with other
 * SwiftUI parts (the composer's) places it itself, as the chip bar places
 * its pills; alone it gets one from `IosIconButton`.
 */
export function SwiftIconButton(props: r<{ look: IconLook }>) {
  const theme = useTheme();
  const { look } = props;
  const ink = iosGlyphInk(theme, look);
  const glyph = useGlyphBox(look.small ? "iconButtonSmall" : "iconButton");
  const circle = iosCircle(theme, look, {
    quiet: useQuietFill(theme),
    fills: useDisabledFills(theme),
  });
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
            // The glyph's weight matches the semibold labels of the buttons beside it.
            font({ size: glyph, weight: "semibold" }),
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

/** The Material colours of an icon button: a standard (tertiary) one keeps its own glyph colour unless it loses something. */
function androidColors(
  theme: r<Theme>,
  look: r<IconLook>,
  quiet: r<ColorValue>,
): MaterialColors {
  if (look.emphasis === "tertiary" && look.tone === "default") return {};
  return materialColors(theme, look, quiet);
}

/**
 * Android: the disabled circle behind a filled or tonal icon button (AD0-112),
 * the disabled fill over the surface's colour, the circle's size inside the
 * 48 dp target. A standard (tertiary) one has no container.
 */
function DisabledDisc(
  props: r<{ theme: Theme; small: boolean; fills: readonly ColorValue[] }>,
) {
  const { theme } = props;
  const side = props.small
    ? theme.size.control.iconButtonSmall
    : theme.size.control.iconButton;
  const room = hitSlopFor(theme, { height: side }).top;
  return (
    <Box
      modifiers={[
        matchParentSize(),
        composePadding(room, room, room, room),
        clip({ type: "circle" }),
        ...props.fills.map((fill: r<ColorValue>) => composeBackground(fill)),
      ]}
    />
  );
}

/**
 * The Material icon button in its 48 dp touch target; a busy one shows its
 * spinner in the same fill. A disabled filled or tonal one is the standard
 * icon button, disabled, on the disabled circle.
 */
function AndroidIconButton(props: r<{ look: IconLook; layout: Placement }>) {
  const theme = useTheme();
  const { look } = props;
  const icon = useModuleIcon(
    look.icon,
    look.small ? "iconButtonSmall" : "iconButton",
  );
  const quiet = useQuietFill(theme);
  const fills = useDisabledFills(theme);
  const disc = look.disabled && look.emphasis !== "tertiary";
  const button = (
    <IconButtonView
      icon={icon}
      description={look.accessibilityLabel}
      variant={disc ? "standard" : VARIANT[look.emphasis]}
      size={look.small ? "xsmall" : "small"}
      disabled={look.disabled}
      busy={look.busy}
      {...androidColors(theme, look, quiet)}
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
      ) : disc ? (
        <Box contentAlignment="center">
          <DisabledDisc theme={theme} small={look.small} fills={fills} />
          {button}
        </Box>
      ) : (
        button
      )}
    </NativeHost>
  );
}

/**
 * A button that is a glyph, in the platform's touch target (44 pt, 48 dp)
 * whatever its drawn size: a Liquid Glass circle on iOS (§0 R-3), M3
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
export function iconLook(props: r<PressProps>): IconLook {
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
