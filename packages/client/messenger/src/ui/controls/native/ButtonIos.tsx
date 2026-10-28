import {
  Button as SwiftButton,
  HStack,
  Image,
  ProgressView,
  RNHostView,
  Text as SwiftText,
  ZStack,
} from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  buttonStyle,
  disabled as disabledModifier,
  font,
  foregroundStyle,
  frame,
  multilineTextAlignment,
  opacity,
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
import { spaceOf } from "../../primitives/layout";
import { symbolFont } from "../../symbols";
import type { Theme } from "../../theme/theme";
import { nativeFont } from "../../theme/typeStyles";
import { useTheme } from "../../theme/useTheme";
import {
  buttonQuietFill,
  iosInk,
  labelStyleOf,
  labelWraps,
  prominentFill,
  useDisabledFills,
  useQuietFill,
  type ButtonLook,
  type ButtonSize,
} from "../look";
import { iosDisabledFill, iosFill } from "./iosFill";
import { PendingLabel } from "./pendingLabel";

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
  /** As wide as the button's room: the bottom action, whose words wrap. */
  wide: boolean;
  /** The most a compact button's words may take before they wrap: the width of the page's content. */
  bound: number;
  colors: Colors;
};

/** The glyph and the words of a button, in its type style. */
function Words(props: r<LabelProps>) {
  const { look, theme } = props;
  // Every emphasis in the button style (semibold): with §0 R-3 a tertiary is drawn as a secondary (AD0-11).
  const style = labelStyleOf(look.size, "ios");
  const typeface = font(nativeFont(style, "ios"));
  const colour = foregroundStyle(iosInk(theme, look));
  // A compact button hugs its words, and a label longer than the page's content wraps at its words: the room a
  // label needs is estimated (`labelWraps`), as SwiftUI wraps text only inside a width it is given.
  const { fontScale } = useWindowDimensions();
  const most = props.bound - 2 * theme.spacing[SIDE[look.size]];
  const room =
    props.wide ||
    !labelWraps(look.label, theme.textStyle[style].rn, fontScale, most)
      ? []
      : [frame({ width: most })];
  return (
    <HStack spacing={theme.spacing[1.5]}>
      {look.icon === undefined ? null : (
        <Image
          systemName={ICONS[look.icon].ios}
          // One weight step heavier than the semibold label beside it (AD0-9).
          modifiers={[symbolFont(style), colour]}
        />
      )}
      <SwiftText
        modifiers={[
          typeface,
          colour,
          multilineTextAlignment("center"),
          ...room,
        ]}
      >
        {look.label}
      </SwiftText>
    </HStack>
  );
}

/**
 * The glyph and the words, or the spinner of a busy button, in the button's
 * capsule. A busy button keeps its width (AD0-30): its words stay in the
 * capsule, unseen, and the spinner sits over them in the words' colour.
 */
function Label(props: r<LabelProps>) {
  const { look, theme } = props;
  const wide = props.wide ? [frame({ maxWidth: Infinity })] : [];
  const shape = capsule(theme, look, props.colors);
  if (look.pending)
    // The words are laid out unseen, so the button has its final frame, and their place is a shimmering slot (C146).
    return (
      <ZStack modifiers={[...wide, ...shape]}>
        <HStack modifiers={[opacity(0)]}>
          <Words {...props} />
        </HStack>
        <RNHostView matchContents>
          <PendingLabel look={look} />
        </RNHostView>
      </ZStack>
    );
  if (!look.busy)
    return (
      <HStack modifiers={[...wide, ...shape]}>
        <Words {...props} />
      </HStack>
    );
  return (
    <ZStack modifiers={[...wide, ...shape]}>
      <HStack modifiers={[opacity(0)]}>
        <Words {...props} />
      </HStack>
      <ProgressView
        modifiers={[progressViewStyle("circular"), tint(iosInk(theme, look))]}
      />
    </ZStack>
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
  props: r<{ look: ButtonLook; wide?: boolean; inRow?: boolean }>,
) {
  const theme = useTheme();
  const { look } = props;
  const { width } = useWindowDimensions();
  const bound = width - 2 * (spaceOf(theme, "screenMargin", width) ?? 0);
  const quiet = useQuietFill(theme);
  const colors = {
    quiet: buttonQuietFill(theme, look, quiet),
    fills: useDisabledFills(theme),
  };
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
        // In a row the touch frame must not make the row taller than its words (a Revoke row was 4 pt above its
        // siblings, T4): the frame's room above and below the capsule overflows the row's line, still pressable.
        ...(props.inRow === true && look.size === "small"
          ? [padding({ vertical: -theme.size.control.hitOverhang })]
          : []),
      ]}
    >
      <Label
        look={look}
        theme={theme}
        wide={props.wide ?? look.size === "large"}
        bound={bound}
        colors={colors}
      />
    </SwiftButton>
  );
}

/**
 * The iOS button in a host of its own: as wide as its layout for the bottom
 * action, else as wide as its words, at every text size (AD1-16). A compact
 * button never takes its width from its layout: in a row or beside a
 * neighbour its layout has none to give, and its words were drawn one letter
 * to a line. A label longer than the page's content wraps at its words.
 */
export function IosButton(props: r<{ look: ButtonLook; layout: Layout }>) {
  const wide = props.look.size === "large";
  return (
    <NativeHost
      layout={props.layout}
      matchContents={wide ? { vertical: true } : true}
    >
      <SwiftButtonPart look={props.look} wide={wide} />
    </NativeHost>
  );
}
