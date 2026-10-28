import {
  Button as SwiftButton,
  HStack,
  Image,
  ScrollView,
} from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  buttonStyle,
  foregroundStyle,
  frame,
  padding,
  scrollClipDisabled,
  useScrollGeometryChange,
  type ModifierConfig,
} from "@expo/ui/swift-ui/modifiers";
import { useRef, useState } from "react";
import {
  Animated,
  ScrollView as NativeScroll,
  useWindowDimensions,
  View,
  type ColorValue,
  type LayoutChangeEvent,
  type NativeScrollEvent,
} from "react-native";
import { badgeCap } from "../../lib/format";
import { IconButtonView } from "../../../modules/material-expressive";
import { HIDDEN } from "../primitives/a11y";
import { NativeHost } from "../primitives/NativeHost";
import { iosHitArea } from "../primitives/nativeModifiers";
import { useGlyphBox } from "../primitives/iconSize";
import { ICONS, type IconName } from "../icons";
import { spaceOf } from "../primitives/layout";
import { useSurface } from "../primitives/surfaceContext";
import type { Theme } from "../theme/theme";
import { symbolFont } from "../symbols";
import { useTheme } from "../theme/useTheme";
import { ComposeChipPart } from "./native/ChipAndroid";
import { pillFill, SwiftChipPart } from "./native/ChipIos";
import type { ChipLook } from "./chipLook";
import { useModuleIcon, useQuietFill } from "./look";
import { Skeleton } from "../feedback/Skeleton";

/** One pill of the bar. */
type ChipBarItem = {
  key: string;
  label: string;
  icon?: IconName;
  /** Unread items behind the pill, drawn after its label in a quieter tone ("Work 3"); zero draws none. */
  count?: number;
};

export type ChipBarProps = {
  items: readonly ChipBarItem[];
  /** The key of the chosen pill. */
  selected: string;
  onChange: (key: string) => void;
  /** The add button, drawn as the last pill: a round pill with a plus (§0 R-7). */
  add?: { label: string; onPress: () => void };
  /** Names the group for a screen reader: "Spaces". */
  accessibilityLabel: string;
};

/** A bar item as a filter pill: its count after its label, quieter than the name (AD0-38), and said as unread. */
function itemLook(
  item: r<ChipBarItem>,
  props: r<ChipBarProps>,
): ChipLook & { key: string } {
  const count = item.count ?? 0;
  return {
    key: item.key,
    label: item.label,
    count: count > 0 ? badgeCap(count) : undefined,
    icon: item.icon,
    selected: item.key === props.selected,
    tone: "default",
    onPress: () => props.onChange(item.key),
    onRemove: undefined,
    accessibilityLabel:
      count > 0 ? `${item.label}, ${badgeCap(count)} unread` : item.label,
  };
}

/**
 * iOS: the add button, last in the bar (AD0-23): a circle of the pills'
 * height in an unchosen pill's quiet fill, its plus 1em of the pills' words.
 */
function SwiftAddPill(props: r<{ add: NonNullable<ChipBarProps["add"]> }>) {
  const theme = useTheme();
  const quiet = useQuietFill(theme);
  const { add } = props;
  const side = theme.size.control.chip;
  return (
    <SwiftButton
      onPress={add.onPress}
      modifiers={[
        buttonStyle("plain"),
        accessibilityLabel(add.label),
        ...iosHitArea(theme.size.hit, add.onPress, true),
      ]}
    >
      <Image
        systemName={ICONS.add.ios}
        modifiers={[
          symbolFont("smallButton"),
          foregroundStyle(theme.color.text.primary),
          frame({ width: side, height: side }),
          ...pillFill(theme, false, quiet, "circle"),
        ]}
      />
    </SwiftButton>
  );
}

/** How far past the bar's trailing edge its pills must run, in points, to count as more to scroll to. */
const MORE_AHEAD = 1;

/**
 * Whether pills lie beyond the bar's trailing edge (AD3-9): false until the
 * scroll view reports its first geometry, and again at the end of the bar. The
 * state changes only when the answer does, so scrolling does not re-render.
 */
function useMoreAhead() {
  const [more, setMore] = useState(false);
  const modifier = useScrollGeometryChange((scroll) => {
    const ahead =
      scroll.contentWidth - scroll.contentOffsetX - scroll.containerWidth >
      MORE_AHEAD;
    setMore((was: boolean) => (was === ahead ? was : ahead));
  });
  // The hook makes a new modifier, with a new listener, on every render, and the scroll view reports its geometry
  // to each new one: a modifier kept from the first render, whose listener only sets state, cannot start a render loop.
  const kept = useRef(modifier);
  return { more, geometry: kept.current };
}

/**
 * The bar's trailing edge dissolving into the surface it sits on, as a list
 * does under the action area (`ActionArea`'s fade): a stack of thin bands of
 * the surface's colour at rising opacity, over the last of the pills. A bar
 * whose pills run past the edge says so wherever it rests, even where the
 * edge falls between two pills, which nothing else in a flat row of pills does.
 * Both platforms draw it while pills lie beyond the edge: iOS 16 pt, Android 56 dp (by how far they do).
 */
function TrailingFade(
  props: r<{ fill: ColorValue; length: number; band: number }>,
) {
  const count = Math.floor(props.length / props.band);
  return (
    <View
      {...HIDDEN}
      pointerEvents="none"
      style={{
        position: "absolute",
        top: 0,
        bottom: 0,
        right: 0,
        width: props.length,
        flexDirection: "row",
      }}
    >
      {Array.from({ length: count }, (_: unknown, index: number) => (
        <View
          key={index}
          style={{
            width: props.band,
            backgroundColor: props.fill,
            opacity: (index + 0.5) / count,
          }}
        />
      ))}
    </View>
  );
}

/** The trailing fade at an opacity that follows the scroll: whole while a label runs on under it, gone at the end. */
function ScrollFade(
  props: r<{
    opacity: number | Animated.AnimatedInterpolation<number>;
    fill: ColorValue;
    length: number;
    band: number;
  }>,
) {
  return (
    <Animated.View
      {...HIDDEN}
      pointerEvents="none"
      style={{
        position: "absolute",
        top: 0,
        bottom: 0,
        right: 0,
        width: props.length,
        opacity: props.opacity,
      }}
    >
      <TrailingFade fill={props.fill} length={props.length} band={props.band} />
    </Animated.View>
  );
}

/**
 * iOS: one SwiftUI host, a horizontal scroll view of flat capsules, the
 * chosen one the accent; the scroll does not clip at its edges. While pills
 * run past its trailing edge that edge fades into the surface (AD3-9).
 */
function IosChipBar(props: r<ChipBarProps & { margin: number }>) {
  const theme = useTheme();
  const { more, geometry } = useMoreAhead();
  const surface = useSurface(theme);
  return (
    <View>
      <IosPills {...props} extra={geometry === null ? [] : [geometry]} />
      {more ? (
        <TrailingFade
          fill={surface.fill}
          length={theme.layout.chipBarEndFade}
          band={theme.spacing[0.5]}
        />
      ) : null}
    </View>
  );
}

/** iOS: the scrolling row of capsules, with the modifiers its caller adds to the scroll view. */
function IosPills(
  props: r<ChipBarProps & { margin: number; extra: readonly ModifierConfig[] }>,
) {
  const theme = useTheme();
  return (
    // The row is as tall as its pills from the first paint, before the native view has measured: a bar that starts
    // at no height and grows moves everything under it (OWN-6, T13).
    <NativeHost
      minHeight={theme.size.control.chip}
      matchContents={{ vertical: true }}
    >
      <ScrollView
        axes="horizontal"
        showsIndicators={false}
        modifiers={[scrollClipDisabled(), ...props.extra]}
      >
        <HStack
          spacing={theme.spacing[2]}
          modifiers={[padding({ horizontal: props.margin })]}
        >
          {props.items.map((item: r<ChipBarItem>) => {
            const look = itemLook(item, props);
            return <SwiftChipPart key={look.key} look={look} />;
          })}
          {props.add === undefined ? null : <SwiftAddPill add={props.add} />}
        </HStack>
      </ScrollView>
    </NativeHost>
  );
}

/**
 * Android: the add button, last in the row (AD0-23): Material's tonal icon
 * button, a circle of the chips' height in their quiet fill, no outline.
 */
function ComposeAddPill(
  props: r<{ add: NonNullable<ChipBarProps["add"]>; icon: string }>,
) {
  const theme = useTheme();
  const quiet = useQuietFill(theme);
  if (props.icon === "") return null;
  return (
    <IconButtonView
      icon={props.icon}
      description={props.add.label}
      variant="tonal"
      size="xsmall"
      containerColor={quiet}
      contentColor={theme.color.text.primary}
      onButtonPress={props.add.onPress}
    />
  );
}

/**
 * Android: the bar's pills in a React Native horizontal scroll view, each a Compose chip in a host of its own, the
 * add button last, so the bar knows its scroll position (a Compose row hosted by `@expo/ui` exposes none): the trailing
 * edge dissolves into the surface only while pills lie beyond it (AD3-9), by how far they do. Its opacity is the
 * remaining distance over the fade's 56 dp, clamped, so it never switches on or off in one frame, and at the end
 * of the bar, or in a bar that fits, it is gone. The row ends in the page's own 16 dp margin, as it starts.
 */
function AndroidChipBar(props: r<ChipBarProps & { margin: number }>) {
  const theme = useTheme();
  const surface = useSurface(theme);
  const fade = theme.layout.chipBarEndFade;
  const plus = useModuleIcon("add", "iconButtonSmall");
  const offset = useRef(new Animated.Value(0)).current;
  const [sizes, setSizes] = useState({ content: 0, layout: 0 });
  // How far the row can scroll; the fade follows the distance left of it.
  const range = sizes.content - sizes.layout;
  const opacity =
    range <= MORE_AHEAD
      ? 0
      : offset.interpolate({
          inputRange: [Math.max(range - fade, 0), range],
          outputRange: [1, 0],
          extrapolate: "clamp",
        });
  return (
    <View>
      <NativeScroll
        horizontal
        showsHorizontalScrollIndicator={false}
        // A sideways drag scrolls the bar and is never the page's swipe between filters.
        nestedScrollEnabled
        onScroll={(event: r<{ nativeEvent: NativeScrollEvent }>) =>
          offset.setValue(event.nativeEvent.contentOffset.x)
        }
        scrollEventThrottle={16}
        onLayout={(event: r<LayoutChangeEvent>) => {
          const { width } = event.nativeEvent.layout;
          setSizes((was: r<typeof sizes>) => ({ ...was, layout: width }));
        }}
        onContentSizeChange={(width: number) =>
          setSizes((was: r<typeof sizes>) => ({ ...was, content: width }))
        }
        contentContainerStyle={{
          alignItems: "center",
          gap: theme.spacing[2],
          paddingHorizontal: props.margin,
        }}
        accessibilityLabel={props.accessibilityLabel}
      >
        {props.items.map((item: r<ChipBarItem>) => {
          const look = itemLook(item, props);
          return (
            <NativeHost
              key={look.key}
              minHeight={theme.size.hit}
              matchContents={{ horizontal: true }}
            >
              <ComposeChipPart look={look} />
            </NativeHost>
          );
        })}
        {props.add === undefined ? null : (
          <NativeHost
            minHeight={theme.size.hit}
            matchContents={{ horizontal: true }}
          >
            <ComposeAddPill add={props.add} icon={plus} />
          </NativeHost>
        )}
      </NativeScroll>
      <ScrollFade
        opacity={opacity}
        fill={surface.fill}
        length={fade}
        band={theme.spacing[0.5]}
      />
    </View>
  );
}

/** How wide a letter of a pill's words runs, as a share of its font size: the semibold pill words measured against the real pills (63, 131 and 129 pt for "All 15", "Falcon team 15" and a longer name). */
const PILL_LETTER = 0.5;

type ChipBarSkeletonProps = {
  /** The pills it will have, by their words: a Space's name, whether it leads with an icon, and, where it will show one, how many digits its count has. */
  pills: readonly r<{ label: string; digits?: number; icon?: true }>[];
  /** Draws the add button's disc last, as the real bar does. */
  add?: boolean;
};

/**
 * The placeholder of a `ChipBar` (OWN-6, T13), at the bar's own size and in the
 * pills' own geometry: the row has the height the real bar has (the pill's on
 * iOS, the touch target's on Android), each placeholder is as wide as the pill
 * of those words (its side padding, its words, the count after them), so the
 * pills that replace them land on their ghosts, and the add disc sits where the
 * add button will. A bar that knows its pills' names (they are local) passes them,
 * so only the counts arrive late.
 */
export function ChipBarSkeleton(props: r<ChipBarSkeletonProps>) {
  const theme = useTheme();
  const margin = useMargin(theme);
  const { fontScale } = useWindowDimensions();
  const ios = theme.platform === "ios";
  const style = theme.textStyle.smallButton.rn;
  const letter =
    PILL_LETTER *
    style.fontSize *
    Math.min(fontScale, style.maxFontSizeMultiplier);
  const side = ios ? theme.spacing[3] : theme.spacing[4];
  const pill = theme.size.control.chip;
  const iconBox = useGlyphBox("smallButton");
  return (
    <View
      {...HIDDEN}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: theme.spacing[2],
        paddingHorizontal: margin,
        height: ios ? pill : theme.size.hit,
      }}
    >
      {props.pills.map((one: r<ChipBarSkeletonProps["pills"][number]>) => (
        <Skeleton.Block
          key={one.label}
          width={
            2 * side +
            (one.icon === true ? iconBox + theme.spacing[1] : 0) +
            one.label.length * letter +
            (one.digits === undefined
              ? 0
              : theme.spacing[1] + one.digits * letter)
          }
          height={pill}
          corner="control"
        />
      ))}
      {props.add === true ? <Skeleton.Circle size={pill} /> : null}
    </View>
  );
}

/** The side margin the bar's first pill lines up with; the row itself runs edge to edge. */
function useMargin(theme: r<Theme>): number {
  const { width } = useWindowDimensions();
  return spaceOf(theme, "screenMargin", width) ?? 0;
}

/**
 * Filters as a horizontally scrolling row of pills, the add button last
 * (§0 R-7): the chosen one in the accent, the rest quiet, counts after the
 * labels in a quieter tone. It runs edge to edge, its first pill at the screen margin. A
 * sideways drag on it scrolls it and is never the page's swipe between
 * filters: the row claims the drag first.
 */
export function ChipBar(props: r<ChipBarProps>) {
  const theme = useTheme();
  const margin = useMargin(theme);
  return (
    <View
      accessibilityLabel={props.accessibilityLabel}
      onMoveShouldSetResponder={() => true}
    >
      {theme.platform === "android" ? (
        <AndroidChipBar {...props} margin={margin} />
      ) : (
        <IosChipBar {...props} margin={margin} />
      )}
    </View>
  );
}
