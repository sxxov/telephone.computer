import { VStack } from "@expo/ui/swift-ui";
import { useFocusEffect } from "expo-router";
import {
  useCallback,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import {
  View,
  useWindowDimensions,
  type ColorValue,
  type LayoutChangeEvent,
} from "react-native";
import {
  KeyboardController,
  useKeyboardHandler,
  useReanimatedKeyboardAnimation,
} from "react-native-keyboard-controller";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  ScrollEdgeView,
  scrollEdgeAvailable,
} from "../../../modules/scroll-edge";
import { snackbar } from "../overlays/snackbar";
import { HIDDEN } from "../primitives/a11y";
import { NativeHost } from "../primitives/NativeHost";
import { spaceOf } from "../primitives/layout";
import { useSurface } from "../primitives/surfaceContext";
import type { Action, ActionTone } from "../primitives/vocabulary";
import type { Theme } from "../theme/theme";
import { useTheme } from "../theme/useTheme";
import { buttonLook } from "./Button";
import { AndroidButton } from "./native/ButtonAndroid";
import { SwiftButtonPart } from "./native/ButtonIos";
import { useInsetReport } from "./actionInset";
import type { ButtonLook } from "./look";

/** An action of the area: its words, its press, and whether it loses something. */
type ActionAreaAction = Action & { tone?: ActionTone };

export type ActionAreaProps = {
  /** The screen's one primary action, always drawn prominent (§0 R-4). */
  primary: ActionAreaAction;
  /** A second, quieter action: glass or tonal (`secondary`, the default), or text (`tertiary`). */
  secondary?: ActionAreaAction & { emphasis?: "secondary" | "tertiary" };
};

/** The two buttons' looks: the primary always prominent and as wide as the margins, the secondary above it. */
function looksOf(props: r<ActionAreaProps>): {
  primary: ButtonLook;
  secondary: ButtonLook | null;
} {
  const { primary, secondary } = props;
  const emphasis = secondary?.emphasis ?? "secondary";
  return {
    primary: buttonLook({ ...primary, emphasis: "primary", size: "large" }),
    secondary:
      secondary === undefined
        ? null
        : buttonLook({
            ...secondary,
            emphasis,
            // A text secondary takes its words' width, centred over the primary.
            size: emphasis === "tertiary" ? "medium" : "large",
          }),
  };
}

/**
 * How far above the area its page-colour fade reaches, on both platforms: the
 * 24 pt step of the layout scale. It is part of what the area takes from the
 * page, so `ActionAreaScope` reports it with the area, and a list's end, a
 * page's last block and the page indicator all read one number.
 */
export function actionFade(theme: r<Theme>): number {
  return theme.spacing[6];
}

/** iOS: how far the buttons stand above the screen's bottom at rest: the home indicator's inset and a step. */
function iosFoot(theme: r<Theme>, inset: number): number {
  return inset + theme.spacing[2];
}

/**
 * iOS: the buttons inside the layout margins just above the home indicator
 * (ui.md 1.7), both in one SwiftUI host, on an opaque area of the page's own
 * colour that runs to the screen's bottom edge, as Android's does: no band, as
 * its colour is the page's, and the page's content never runs through the
 * button, around it or below it (AD0-104, AD1-2, AD0-54). The page's rows end
 * a step above the buttons, where the area begins, and dissolve into it
 * through the fade `ActionArea` draws over its top, as on Android (AD0-104).
 * The area is also the container of the module's scroll edge effect, which the
 * system draws once the page has scrolled; a build without the module draws
 * the same area as a view.
 */
function IosArea(
  props: r<{
    looks: ReturnType<typeof looksOf>;
    bottom: number;
    margin: number;
    page: ColorValue;
  }>,
) {
  const theme = useTheme();
  const { primary, secondary } = props.looks;
  const area = {
    gap: theme.spacing[2],
    paddingHorizontal: props.margin,
    paddingTop: theme.layout.actionArea,
    paddingBottom: iosFoot(theme, props.bottom),
    backgroundColor: props.page,
  } as const;
  const buttons = (
    <NativeHost matchContents={{ vertical: true }}>
      <VStack spacing={theme.spacing[2]}>
        {secondary === null ? null : <SwiftButtonPart look={secondary} />}
        <SwiftButtonPart look={primary} />
      </VStack>
    </NativeHost>
  );
  return scrollEdgeAvailable() ? (
    <ScrollEdgeView style={area}>{buttons}</ScrollEdgeView>
  ) : (
    <View style={area}>{buttons}</View>
  );
}

/** Android: the secondary over the primary, M3 Expressive's medium (56 dp) filled button (ui.md 1.10). */
function AndroidArea(props: r<{ looks: ReturnType<typeof looksOf> }>) {
  const { primary, secondary } = props.looks;
  return (
    <>
      {secondary === null ? null : (
        <AndroidButton
          look={secondary}
          layout={secondary.size === "large" ? {} : { alignSelf: "center" }}
        />
      )}
      <AndroidButton look={primary} layout={{}} />
    </>
  );
}

/** Where the area floats, at the screen's bottom over the content. */
const FLOAT = { position: "absolute", left: 0, right: 0, bottom: 0 } as const;

/**
 * iOS: the area laid out on the keyboard, frame by frame. Its `bottom` is the keyboard's own animated height (the
 * keyboard-controller's shared value, which follows the system's curve and a drag that puts it away) a step above its
 * top, never less than the area's own foot (the home indicator's inset and the area's bottom padding, `rest`), so the
 * buttons rise and fall with the pad's top edge, with no band between them and no second hop at the foot. It is a layout
 * offset, not a transform: a translated native view showed the press but its SwiftUI button never answered it
 * (keyboard-controller's sticky view, v0.1 first-run). A page that mounts while the keyboard is leaving (a step's
 * Continue puts the field away and the next step's buttons come in) stays at its foot, as the pad slides away over it,
 * until the keyboard comes again: its buttons are in their place from their first frame and never move after it,
 * instead of riding down with a pad they were not above.
 */
function KeyboardLift(
  props: r<{ rest: number; gap: number; children: ReactNode }>,
) {
  const { height, progress } = useReanimatedKeyboardAnimation();
  const { rest, gap } = props;
  const follows = useSharedValue(KeyboardController.isVisible());
  useKeyboardHandler(
    {
      onStart: (event) => {
        "worklet";
        if (event.height > 0) follows.value = true;
      },
    },
    [],
  );
  const lift = useAnimatedStyle(() => ({
    // A pad that has come up always carries the buttons, whatever the page missed of its start.
    bottom:
      follows.value || progress.value >= 0.99
        ? Math.max(0, gap - rest - height.value)
        : 0,
  }));
  return <Animated.View style={[FLOAT, lift]}>{props.children}</Animated.View>;
}

/** Where the area sits: at the screen's bottom, over the content; iOS pads and fills it in `IosArea`, Android here, in the page's own colour. */
function areaStyle(
  theme: r<Theme>,
  place: r<{ bottom: number; page: ColorValue }>,
) {
  const { bottom } = place;
  const edge = theme.layout.actionArea;
  const gap = theme.spacing[2];
  if (theme.platform === "ios") return { gap };
  return {
    ...FLOAT,
    gap,
    paddingHorizontal: edge,
    paddingTop: edge,
    paddingBottom: bottom + edge,
    // The page it stands on: a screen's base, or a sheet's own (modal) base.
    backgroundColor: place.page,
  };
}

/**
 * Where a list ends under a bottom area, one drawing for both platforms
 * (AD0-104): the page's own colour, clear at the top and whole at the bottom,
 * over the last of the content, so rows dissolve into the area instead of
 * being cut through by its edge, as a Material list fades under a bottom bar
 * and the system's scroll edge effect does under an iOS one. It is a stack of
 * thin bands (the smallest step of the layout scale) of that colour at rising
 * opacity, not a vector gradient: iOS colours are dynamic or system colours,
 * which the vector renderer cannot draw, and a band takes any colour the page
 * has, in light and dark. It takes no touches and is hidden from screen
 * readers.
 */
function Fade(props: r<{ page: ColorValue; height: number; band: number }>) {
  const { height, band } = props;
  const count = Math.floor(height / band);
  return (
    <View
      {...HIDDEN}
      pointerEvents="none"
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        top: -height,
        height,
      }}
    >
      {Array.from({ length: count }, (_: unknown, index: number) => (
        <View
          key={index}
          style={{
            height: band,
            backgroundColor: props.page,
            opacity: (index + 0.5) / count,
          }}
        />
      ))}
    </View>
  );
}

/** The fade of the page's colour that ends content above a floating bottom: the area's own, for the selection bar's floor too (AD5-6). */
export function pageFade(
  props: r<{ page: ColorValue; height: number; band: number }>,
): ReactElement {
  return <Fade {...props} />;
}

/**
 * The bottom of a screen: one primary action, always prominent (§0 R-4), and
 * an optional secondary above it. iOS: the primary in the accent and a
 * secondary in the inset fill (or a quieter text action), floating over the
 * content, which ends above it. Android: M3 Expressive's medium filled
 * button, full width inside the margins, 16 dp above the navigation bar, a
 * tonal or text secondary above it, on the page's own colour with no band,
 * shadow or divider (ui.md 1.10). Both end the content above them in the
 * page's colour, the 24 pt fade (`actionFade`). It reports the room it takes,
 * fade included, to its `ActionAreaScope`, so the content above it ends clear
 * of the area and of its fade. While its screen is on top it also tells the
 * snackbar how far it reaches (`snackbar.liftAbove`), so a snackbar rests
 * above the area's primary button, on the area's own top padding, and never
 * covers it. On iOS it stands on the keyboard while a field is focused, as the keyboard would otherwise cover
 * Continue (and a number pad has no return key to go on with); Android's window resizes above its keyboard.
 */
export function ActionArea(props: r<ActionAreaProps>) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const report = useInsetReport();
  const looks = looksOf(props);
  const margin = spaceOf(theme, "screenMargin", width) ?? 0;
  const page = useSurface(theme).fill;
  const fade = actionFade(theme);
  const [reach, setReach] = useState(0);
  useFocusEffect(
    useCallback(
      () => (reach > 0 ? snackbar.liftAbove(reach) : undefined),
      [reach],
    ),
  );
  const area = (
    <View
      style={areaStyle(theme, { bottom: insets.bottom, page })}
      onLayout={(event: r<LayoutChangeEvent>) => {
        const { height } = event.nativeEvent.layout;
        setReach(height);
        // The area's own top padding is the step between the fade's end and the buttons.
        report(height + fade);
      }}
    >
      {/* The list under the area fades into it instead of being cut through by its edge (AD0-104). */}
      <Fade page={page} height={fade} band={theme.spacing[0.5]} />
      {theme.platform === "android" ? (
        <AndroidArea looks={looks} />
      ) : (
        <IosArea
          looks={looks}
          bottom={insets.bottom}
          margin={margin}
          page={page}
        />
      )}
    </View>
  );
  // The keyboard's top replaces the home indicator's inset, which it covers: the buttons stand a step above it.
  return theme.platform === "ios" ? (
    <KeyboardLift rest={iosFoot(theme, insets.bottom)} gap={theme.spacing[4]}>
      {area}
    </KeyboardLift>
  ) : (
    area
  );
}
