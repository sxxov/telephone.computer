import { GlassEffectContainer, VStack } from "@expo/ui/swift-ui";
import {
  View,
  useWindowDimensions,
  type ColorValue,
  type LayoutChangeEvent,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  ScrollEdgeView,
  scrollEdgeAvailable,
} from "../../../modules/scroll-edge";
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
 * iOS: the glass floats over the content with nothing around it, inside the
 * layout margins just above the home indicator (ui.md 1.7); both buttons are
 * drawn in one SwiftUI host inside one glass container, so neighbouring glass
 * is drawn together. The host sits in the module's scroll edge container
 * (AD0-104), so the page's content fades under the glass as under the
 * system's own bars and never runs through it; a build without the module
 * draws the host alone.
 */
function IosArea(props: r<{ looks: ReturnType<typeof looksOf> }>) {
  const theme = useTheme();
  const { primary, secondary } = props.looks;
  const buttons = (
    <NativeHost matchContents={{ vertical: true }}>
      <GlassEffectContainer spacing={theme.spacing[1]}>
        <VStack spacing={theme.spacing[2]}>
          {secondary === null ? null : <SwiftButtonPart look={secondary} />}
          <SwiftButtonPart look={primary} />
        </VStack>
      </GlassEffectContainer>
    </NativeHost>
  );
  return scrollEdgeAvailable() ? (
    <ScrollEdgeView>{buttons}</ScrollEdgeView>
  ) : (
    buttons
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

/** Where the area sits: floating over the content on iOS, an opaque band of the page's own colour on Android. */
function areaStyle(
  theme: r<Theme>,
  place: r<{ bottom: number; margin: number; page: ColorValue }>,
) {
  const { bottom, margin } = place;
  const edge = theme.layout.actionArea;
  const common = {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    gap: theme.spacing[2],
  } as const;
  if (theme.platform === "ios")
    return {
      ...common,
      paddingHorizontal: margin,
      paddingBottom: bottom + theme.spacing[2],
    };
  return {
    ...common,
    paddingHorizontal: edge,
    paddingTop: edge,
    paddingBottom: bottom + edge,
    // The page it stands on: a screen's base, or a sheet's own (modal) base.
    backgroundColor: place.page,
  };
}

/**
 * The bottom of a screen: one primary action, always prominent (§0 R-4), and
 * an optional secondary above it. iOS: `glassProminent` in the accent and a
 * `glass` secondary (or a quieter glass text action), floating over the
 * content, which scrolls under it. Android: M3 Expressive's medium filled
 * button, full width inside the margins, 16 dp above the navigation bar, a
 * tonal or text secondary above it, on the page's own colour with no band,
 * shadow or divider (ui.md 1.10). It reports the room it takes to its
 * `ActionAreaScope`, so the content above it ends clear of it.
 */
export function ActionArea(props: r<ActionAreaProps>) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const report = useInsetReport();
  const looks = looksOf(props);
  const margin = spaceOf(theme, "screenMargin", width) ?? 0;
  const page = useSurface(theme).fill;
  return (
    <View
      style={areaStyle(theme, { bottom: insets.bottom, margin, page })}
      onLayout={(event: r<LayoutChangeEvent>) =>
        // The content's end sits a step above the area's top on iOS, where the area has no top padding.
        report(
          event.nativeEvent.layout.height +
            (theme.platform === "ios" ? theme.layout.actionArea : 0),
        )
      }
    >
      {theme.platform === "android" ? (
        <AndroidArea looks={looks} />
      ) : (
        <IosArea looks={looks} />
      )}
    </View>
  );
}
