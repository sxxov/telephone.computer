import { CircularProgressIndicator } from "@expo/ui/jetpack-compose";
import { size as composeSize } from "@expo/ui/jetpack-compose/modifiers";
import { Button as SwiftButton, Image, ProgressView } from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  buttonBorderShape,
  buttonStyle,
  controlSize,
  disabled as disabledModifier,
  font,
  foregroundStyle,
  progressViewStyle,
  tint,
} from "@expo/ui/swift-ui/modifiers";
import {
  IconButtonView,
  type IconButtonViewProps,
} from "../../../modules/material-expressive";
import { NativeHost } from "../primitives/NativeHost";
import type { Layout as Placement } from "../primitives/placement";
import { iosHitArea } from "../primitives/nativeModifiers";
import { ICONS, type IconName } from "../icons";
import { Menu } from "../overlays/Menu";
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
  useModuleIcon,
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

/** The system button style of each emphasis on iOS: prominent glass, glass, or the glyph alone. */
const IOS_STYLE = {
  primary: "glassProminent",
  secondary: "glass",
  tertiary: "borderless",
} as const satisfies Record<Emphasis, string>;

/**
 * The SwiftUI button of an icon button on iOS: a glass circle (prominent for
 * the primary), or the glyph alone (tertiary). It has no host, so a row that
 * shares one glass container with other SwiftUI parts (the composer's) places
 * it itself, as the chip bar places its pills; alone it gets one from
 * `IosIconButton`.
 */
export function SwiftIconButton(props: r<{ look: IconLook }>) {
  const theme = useTheme();
  const { look } = props;
  const ink = iosInk(theme, look);
  const glyph = theme.size.icon[look.small ? "buttonSmall" : "button"].glyph;
  return (
    <SwiftButton
      onPress={look.onPress}
      modifiers={[
        buttonStyle(IOS_STYLE[look.emphasis]),
        buttonBorderShape("circle"),
        controlSize(look.small ? "small" : "regular"),
        ...(look.emphasis === "primary"
          ? [tint(prominentFill(theme, look.tone))]
          : []),
        disabledModifier(look.disabled),
        accessibilityLabel(look.accessibilityLabel),
        ...iosHitArea(theme.size.hit, look.onPress, !look.blocked),
      ]}
    >
      {look.busy ? (
        <ProgressView modifiers={[progressViewStyle("circular"), tint(ink)]} />
      ) : (
        <Image
          systemName={ICONS[look.icon].ios}
          modifiers={[
            // The glyph's weight matches the semibold labels of the buttons beside it.
            font({ size: glyph, weight: "semibold" }),
            foregroundStyle(ink),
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
function androidColors(theme: r<Theme>, look: r<IconLook>): MaterialColors {
  if (look.emphasis === "tertiary" && look.tone === "default") return {};
  return materialColors(theme, look);
}

/** The Material icon button, or the spinner of a busy one, in its 48 dp touch target. */
function AndroidIconButton(props: r<{ look: IconLook; layout: Placement }>) {
  const theme = useTheme();
  const { look } = props;
  const icon = useModuleIcon(look.icon);
  const spinner = theme.size.icon.buttonSmall.glyph;
  return (
    <NativeHost
      layout={props.layout}
      size={{ width: theme.size.hit, height: theme.size.hit }}
    >
      {look.busy ? (
        <CircularProgressIndicator
          modifiers={[composeSize(spinner, spinner)]}
        />
      ) : icon === "" ? (
        // Drawn once its symbol is: the touch target keeps its room meanwhile.
        <></>
      ) : (
        <IconButtonView
          icon={icon}
          description={look.accessibilityLabel}
          variant={VARIANT[look.emphasis]}
          size={look.small ? "xsmall" : "small"}
          disabled={look.disabled}
          {...androidColors(theme, look)}
          onButtonPress={look.onPress}
        />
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
