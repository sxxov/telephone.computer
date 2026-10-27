import { Box } from "@expo/ui/jetpack-compose";
import {
  background,
  clip,
  matchParentSize,
  padding,
} from "@expo/ui/jetpack-compose/modifiers";
import type { ColorValue } from "react-native";
import {
  ButtonView,
  type ExpressiveSize,
} from "../../../../modules/material-expressive";
import { hitSlopFor } from "../../primitives/hit";
import { NativeHost } from "../../primitives/NativeHost";
import type { Layout } from "../../primitives/placement";
import type { Theme } from "../../theme/theme";
import { useTheme } from "../../theme/useTheme";
import {
  glyphRoleOf,
  materialColors,
  useDisabledFills,
  useModuleIcon,
  useQuietFill,
  type ButtonLook,
  type ButtonSize,
} from "../look";

/** M3 Expressive's button size for each kit size: XS (32 dp) in a row, S (40) in content, M (56) at the bottom. */
const EXPRESSIVE: Record<ButtonSize, ExpressiveSize> = {
  small: "xsmall",
  medium: "small",
  large: "medium",
};

/** Material's variant for each emphasis: filled, tonal and text. */
const VARIANT = {
  primary: "filled",
  secondary: "tonal",
  tertiary: "text",
} as const;

/**
 * The capsule behind a disabled button: the one disabled look of every
 * emphasis (AD0-112), the disabled fill over the surface's own colour, so it
 * is opaque (AD0-104). It fills the button's box less the room Material adds
 * around a button shorter than the 48 dp touch target, so it is the
 * button's own height.
 */
function DisabledCapsule(
  props: r<{ theme: Theme; size: ButtonSize; fills: readonly ColorValue[] }>,
) {
  const { theme } = props;
  const room = hitSlopFor(theme, {
    height: theme.size.control.button[props.size],
  }).top;
  return (
    <Box
      modifiers={[
        matchParentSize(),
        padding(0, room, 0, room),
        clip({ type: "circle" }),
        ...props.fills.map((fill: r<ColorValue>) => background(fill)),
      ]}
    />
  );
}

/**
 * The Compose part of the Android button, for a host of its own
 * (`AndroidButton`) or a host that draws several controls (a form row):
 * M3 Expressive's filled, tonal or text button at its token size (XS, S or
 * M) from the app's Material module, with the size's padding, label style,
 * icon and pressed-shape morph. A bottom action spans its room, a busy
 * button shows its spinner, and a spoken label that differs from the words
 * is what TalkBack says. A disabled button of any emphasis is Material's
 * disabled text button on the disabled capsule, so it is quieter than every
 * enabled one (AD0-112); the tonal container is the surface's inset fill.
 */
export function ComposeButtonPart(props: r<{ look: ButtonLook }>) {
  const theme = useTheme();
  const { look } = props;
  const icon = useModuleIcon(look.icon, glyphRoleOf(look.size, "android"));
  const quiet = useQuietFill(theme);
  const fills = useDisabledFills(theme);
  const button = (
    <ButtonView
      label={look.label}
      variant={look.disabled ? "text" : VARIANT[look.emphasis]}
      size={EXPRESSIVE[look.size]}
      // Always a string: the view's icon is not nullable, and "" draws none (a prop left out would be set to null).
      icon={icon}
      disabled={look.disabled}
      fillWidth={look.size === "large"}
      busy={look.busy}
      {...(look.accessibilityLabel === look.label
        ? {}
        : { description: look.accessibilityLabel })}
      {...materialColors(theme, look, quiet)}
      onButtonPress={look.onPress}
    />
  );
  if (!look.disabled) return button;
  return (
    <Box contentAlignment="center">
      <DisabledCapsule theme={theme} size={look.size} fills={fills} />
      {button}
    </Box>
  );
}

/**
 * The Android button in a host of its own, at least the 48 dp touch target
 * tall: as wide as its layout for the bottom action, else as wide as its label.
 */
export function AndroidButton(props: r<{ look: ButtonLook; layout: Layout }>) {
  const theme = useTheme();
  const wide = props.look.size === "large";
  return (
    <NativeHost
      layout={props.layout}
      minHeight={theme.size.hit}
      {...(wide ? {} : { matchContents: { horizontal: true } })}
    >
      <ComposeButtonPart look={props.look} />
    </NativeHost>
  );
}
