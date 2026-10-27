import { VStack } from "@expo/ui/swift-ui";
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
import { EdgeFadeAndroid } from "./native/EdgeFadeAndroid";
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
 * iOS: the buttons inside the layout margins just above the home indicator
 * (ui.md 1.7), both in one SwiftUI host, on an opaque area of the page's own
 * colour that runs to the screen's bottom edge, as Android's does: no band, as
 * its colour is the page's, and the page's content never runs through the
 * button, around it or below it (AD0-104, AD1-2, AD0-54). The page's rows end
 * a step above the buttons, where the area begins. The area is also the
 * container of the module's scroll edge effect, which the system draws once the
 * page has scrolled; a build without the module draws the same area as a view.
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
    paddingBottom: props.bottom + theme.spacing[2],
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

/** Where the area sits: at the screen's bottom, over the content; iOS pads and fills it in `IosArea`, Android here, in the page's own colour. */
function areaStyle(
  theme: r<Theme>,
  place: r<{ bottom: number; page: ColorValue }>,
) {
  const { bottom } = place;
  const edge = theme.layout.actionArea;
  const common = {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    gap: theme.spacing[2],
  } as const;
  if (theme.platform === "ios") return common;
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
 * an optional secondary above it. iOS: the primary in the accent and a
 * secondary in the inset fill (or a quieter text action), floating over the
 * content, which ends above it. Android: M3 Expressive's medium filled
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
      style={areaStyle(theme, { bottom: insets.bottom, page })}
      onLayout={(event: r<LayoutChangeEvent>) =>
        // The area's own top padding is the step between the content's end and the buttons.
        report(event.nativeEvent.layout.height)
      }
    >
      {theme.platform === "android" ? (
        <>
          {/* The list under the area fades into it instead of being cut through by its edge (AD0-104). */}
          <View
            pointerEvents="none"
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              top: -theme.spacing[6],
              height: theme.spacing[6],
            }}
          >
            <EdgeFadeAndroid color={page} />
          </View>
          <AndroidArea looks={looks} />
        </>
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
}
