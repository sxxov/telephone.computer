import {
  Button as SwiftButton,
  HStack,
  Image,
  ProgressView,
  Text as SwiftText,
} from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  buttonBorderShape,
  buttonStyle,
  controlSize,
  disabled as disabledModifier,
  font,
  foregroundStyle,
  frame,
  progressViewStyle,
  tint,
  type ModifierConfig,
} from "@expo/ui/swift-ui/modifiers";
import { NativeHost } from "../../primitives/NativeHost";
import type { Layout } from "../../primitives/placement";
import { iosHitArea } from "../../primitives/nativeModifiers";
import { ICONS } from "../../icons";
import type { Theme } from "../../theme/theme";
import { nativeFont } from "../../theme/typeStyles";
import { useTheme } from "../../theme/useTheme";
import {
  iosInk,
  labelStyleOf,
  prominentFill,
  type ButtonLook,
  type ButtonSize,
} from "../look";

/** The system's control size for each button size: a row's capsule, content's, and the bottom action's. */
const CONTROL_SIZE = {
  small: "small",
  medium: "regular",
  large: "large",
} as const satisfies Record<ButtonSize, string>;

/** The label's font, and the glyph's, which scales with it. */
function labelFont(look: r<ButtonLook>) {
  // A tertiary action is the quietest glass: the same style at its regular weight.
  const style = nativeFont(labelStyleOf(look.size, "ios"), "ios");
  return look.emphasis === "tertiary"
    ? { ...style, weight: "regular" as const }
    : style;
}

/** The glyph and the words, or the spinner of a busy button; as wide as the button for the bottom action. */
function Label(props: r<{ look: ButtonLook; theme: Theme }>) {
  const { look, theme } = props;
  const wide = look.size === "large" ? [frame({ maxWidth: Infinity })] : [];
  if (look.busy)
    return (
      <ProgressView
        modifiers={[
          progressViewStyle("circular"),
          tint(iosInk(theme, look)),
          ...wide,
        ]}
      />
    );
  const ink = foregroundStyle(iosInk(theme, look));
  const typeface = font(labelFont(look));
  return (
    <HStack spacing={theme.spacing[1.5]} modifiers={wide}>
      {look.icon === undefined ? null : (
        <Image systemName={ICONS[look.icon].ios} modifiers={[typeface, ink]} />
      )}
      <SwiftText modifiers={[typeface, ink]}>{look.label}</SwiftText>
    </HStack>
  );
}

/** The modifiers that make the system button: glass or prominent glass, its size, its touch area. */
function buttonModifiers(
  theme: r<Theme>,
  look: r<ButtonLook>,
): ModifierConfig[] {
  const primary = look.emphasis === "primary";
  return [
    buttonStyle(primary ? "glassProminent" : "glass"),
    buttonBorderShape("capsule"),
    controlSize(CONTROL_SIZE[look.size]),
    ...(primary ? [tint(prominentFill(theme, look.tone))] : []),
    disabledModifier(look.disabled),
    accessibilityLabel(look.accessibilityLabel),
    // A small or content button is shorter than 44 pt: it sits in a frame of the touch target, which presses it.
    ...(look.size === "large"
      ? []
      : iosHitArea(theme.size.hit, look.onPress, !look.blocked)),
  ];
}

/**
 * The SwiftUI part of the iOS button, for a host of its own (`IosButton`) or
 * a host that draws several controls (the action area's glass container, a
 * form row): every button is Liquid Glass, the screen's one primary
 * `glassProminent` in the accent and the rest `glass` (§0 R-3, R-4), at the
 * system's control size, with the icon before the label.
 */
export function SwiftButtonPart(props: r<{ look: ButtonLook }>) {
  const theme = useTheme();
  const { look } = props;
  return (
    <SwiftButton
      onPress={look.onPress}
      {...(look.tone === "destructive" ? { role: "destructive" as const } : {})}
      modifiers={buttonModifiers(theme, look)}
    >
      <Label look={look} theme={theme} />
    </SwiftButton>
  );
}

/** The iOS button in a host of its own: as wide as its layout for the bottom action, else as wide as its label. */
export function IosButton(props: r<{ look: ButtonLook; layout: Layout }>) {
  const wide = props.look.size === "large";
  return (
    <NativeHost
      layout={props.layout}
      matchContents={wide ? { vertical: true } : true}
    >
      <SwiftButtonPart look={props.look} />
    </NativeHost>
  );
}
