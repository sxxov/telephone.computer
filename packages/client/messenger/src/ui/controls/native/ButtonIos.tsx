import {
  Button as SwiftButton,
  HStack,
  Image,
  ProgressView,
  Text as SwiftText,
} from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  buttonStyle,
  disabled as disabledModifier,
  font,
  foregroundStyle,
  frame,
  multilineTextAlignment,
  padding,
  progressViewStyle,
  tint,
  type ModifierConfig,
} from "@expo/ui/swift-ui/modifiers";
import { useWindowDimensions, type ColorValue } from "react-native";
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
  useDisabledFills,
  useQuietFill,
  type ButtonLook,
  type ButtonSize,
} from "../look";
import { iosDisabledFill, iosFill } from "./iosFill";

/**
 * The fill of a disabled button (AD0-10, AD0-104), on the button itself and
 * not in its label: SwiftUI dims a disabled button's label to a fraction of
 * its opacity, which turned a fill drawn inside it into a see-through one,
 * and the page's rows ran through it. Outside, the disabled fill over the
 * surface's colour stays whole, and only the words are dimmed.
 */
function disabledFill(
  look: r<ButtonLook>,
  colors: r<Colors>,
): ModifierConfig[] {
  return look.disabled ? iosDisabledFill(colors.fills, "capsule") : [];
}

/** The side padding of each button size: a row's capsule, content's, and the bottom action's. */
const SIDE = {
  small: 3,
  medium: 4,
  large: 5,
} as const satisfies Record<ButtonSize, keyof Theme["spacing"]>;

type Colors = { quiet: ColorValue; fills: readonly ColorValue[] };

/**
 * A button's capsule: the theme's height for its size and its side padding,
 * then its fill (AD0-3, AD0-10): the accent (or the destructive red) for
 * the primary and the surface's inset fill for the rest, each over Liquid
 * Glass (§0 R-3); a disabled button of any emphasis the disabled fill over
 * the surface's colour, with no glass, so it is opaque (AD0-104) and quieter
 * than every enabled control. The same capsule at every state, so nothing
 * moves when a button turns on.
 */
function capsule(
  theme: r<Theme>,
  look: r<ButtonLook>,
  colors: r<Colors>,
): ModifierConfig[] {
  // A disabled button's fill is drawn outside the button (`disabledFill`): inside it the system's dimming would make it see-through.
  const fill = look.disabled
    ? []
    : iosFill(
        look.emphasis === "primary"
          ? prominentFill(theme, look.tone)
          : colors.quiet,
        "capsule",
        true,
      );
  return [
    padding({ horizontal: theme.spacing[SIDE[look.size]] }),
    frame({ minHeight: theme.size.control.button[look.size] }),
    ...fill,
  ];
}

type LabelProps = {
  look: ButtonLook;
  theme: Theme;
  /** As wide as the button's room: the bottom action, and any button at the large text sizes, whose words wrap. */
  wide: boolean;
  colors: Colors;
};

/** The glyph and the words, or the spinner of a busy button, in the button's capsule. */
function Label(props: r<LabelProps>) {
  const { look, theme } = props;
  const wide = props.wide ? [frame({ maxWidth: Infinity })] : [];
  const shape = capsule(theme, look, props.colors);
  const ink = iosInk(theme, look);
  if (look.busy)
    return (
      <HStack modifiers={[...wide, ...shape]}>
        <ProgressView modifiers={[progressViewStyle("circular"), tint(ink)]} />
      </HStack>
    );
  // Every emphasis in the button style (semibold): with §0 R-3 a tertiary is drawn as a secondary (AD0-11).
  const typeface = font(nativeFont(labelStyleOf(look.size, "ios"), "ios"));
  const colour = foregroundStyle(ink);
  return (
    <HStack spacing={theme.spacing[1.5]} modifiers={[...wide, ...shape]}>
      {look.icon === undefined ? null : (
        <Image
          systemName={ICONS[look.icon].ios}
          modifiers={[typeface, colour]}
        />
      )}
      <SwiftText
        modifiers={[typeface, colour, multilineTextAlignment("center")]}
      >
        {look.label}
      </SwiftText>
    </HStack>
  );
}

/**
 * The SwiftUI part of the iOS button, for a host of its own (`IosButton`) or
 * a host that draws several controls (the action area's glass container, a
 * form row): a plain button around its capsule, the screen's one primary in
 * the accent (R-4) and the rest in the quiet fill, each over Liquid Glass
 * (R-3), with the icon before the label. A tertiary is drawn as a secondary,
 * as R-3 leaves iOS one glass look. `wide` spans the room it is given.
 */
export function SwiftButtonPart(
  props: r<{ look: ButtonLook; wide?: boolean }>,
) {
  const theme = useTheme();
  const { look } = props;
  const colors = { quiet: useQuietFill(theme), fills: useDisabledFills(theme) };
  return (
    <SwiftButton
      onPress={look.onPress}
      {...(look.tone === "destructive" ? { role: "destructive" as const } : {})}
      modifiers={[
        buttonStyle("plain"),
        disabledModifier(look.disabled),
        ...disabledFill(look, colors),
        accessibilityLabel(look.accessibilityLabel),
        // A small or content button is shorter than 44 pt: it sits in a frame of the touch target, which presses it.
        ...(look.size === "large"
          ? []
          : iosHitArea(theme.size.hit, look.onPress, !look.blocked)),
      ]}
    >
      <Label
        look={look}
        theme={theme}
        wide={props.wide ?? look.size === "large"}
        colors={colors}
      />
    </SwiftButton>
  );
}

/**
 * The iOS button in a host of its own: as wide as its layout for the bottom
 * action, else as wide as its label. From the large text sizes it takes the
 * width of its layout and its words wrap, so a long label is never cut off
 * or run off the screen (ui.md 6.11, AD0-105).
 */
export function IosButton(props: r<{ look: ButtonLook; layout: Layout }>) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const wide =
    props.look.size === "large" || fontScale >= theme.layout.largeTextFrom;
  return (
    <NativeHost
      layout={props.layout}
      matchContents={wide ? { vertical: true } : true}
    >
      <SwiftButtonPart look={props.look} wide={wide} />
    </NativeHost>
  );
}
