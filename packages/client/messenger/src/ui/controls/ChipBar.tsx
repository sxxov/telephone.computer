import { Row } from "@expo/ui/jetpack-compose";
import {
  fillMaxWidth,
  horizontalScroll,
  padding as composePadding,
  semantics,
} from "@expo/ui/jetpack-compose/modifiers";
import {
  Button as SwiftButton,
  GlassEffectContainer,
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
import { useWindowDimensions, View, type ColorValue } from "react-native";
import { badgeCap } from "../../lib/format";
import { IconButtonView } from "../../../modules/material-expressive";
import { HIDDEN } from "../primitives/a11y";
import { Text } from "../primitives/Text";
import { NativeHost } from "../primitives/NativeHost";
import { iosHitArea } from "../primitives/nativeModifiers";
import { useGlyphBox } from "../primitives/iconSize";
import { ICONS, type IconName } from "../icons";
import { spaceOf } from "../primitives/layout";
import { useSurface } from "../primitives/surfaceContext";
import type { Theme } from "../theme/theme";
import { symbolFont } from "../symbols";
import { useTheme } from "../theme/useTheme";
import { useInsertSpring } from "../feedback/arrival";
import { ComposeChipPart } from "./native/ChipAndroid";
import { countRoom, pillGlass, SwiftChipPart } from "./native/ChipIos";
import type { ChipLook } from "./chipLook";
import { useModuleIcon, useQuietFill } from "./look";
import { Skeleton } from "../feedback/Skeleton";

/** One pill of the bar. */
type ChipBarItem = {
  key: string;
  label: string;
  icon?: IconName;
  /**
   * Unread items behind the pill, drawn after its label in a quieter tone ("Work 3"); zero draws none. `"pending"`
   * is a count still on its way (C146): its slot is a bar of ink two digits wide under its own shimmer, so the
   * pill has its final width and the number replaces the bar in place (Android's native pill draws it from
   * `countPending`: Kotlin, a build away).
   */
  count?: number | "pending";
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
  /** iOS: the pill whose trailing edge the bar reports (points from the window's left), each time it is laid out. */
  edge?: { key: string; onEdge: (right: number) => void };
};

/** A bar item as a filter pill: its count after its label, quieter than the name (AD0-38), and said as unread. */
function itemLook(
  item: r<ChipBarItem>,
  props: r<ChipBarProps>,
): ChipLook & { key: string } {
  const pending = item.count === "pending";
  const count = pending ? 0 : (item.count ?? 0);
  return {
    key: item.key,
    label: item.label,
    count: count > 0 ? badgeCap(count) : undefined,
    countPending: pending,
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
 * height in an unchosen pill's plain glass, its plus 1em of the pills' words.
 */
function SwiftAddPill(props: r<{ add: NonNullable<ChipBarProps["add"]> }>) {
  const theme = useTheme();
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
          ...pillGlass(theme, false, "circle"),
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

/**
 * iOS: one SwiftUI host, a horizontal scroll view of glass capsules in one
 * glass container (C147), the chosen one the accent's tinted glass; the scroll does not clip at its edges. While pills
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
  // A count arriving widens its pill and moves the pills after it: the row grows on one short spring, never in one frame.
  const room = useInsertSpring(
    props.items.reduce(
      (sum: number, item: r<ChipBarItem>) =>
        (sum * 5 + countRoom(itemLook(item, props))) % 1e9,
      0,
    ),
  );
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
        {/* The pills are neighbours: one glass container, so their glass merges and morphs together. */}
        <GlassEffectContainer spacing={theme.spacing[1]}>
          <HStack
            spacing={theme.spacing[2]}
            modifiers={[padding({ horizontal: props.margin }), ...room]}
          >
            {props.items.map((item: r<ChipBarItem>) => {
              const look = itemLook(item, props);
              return (
                <SwiftChipPart
                  key={look.key}
                  look={look}
                  {...(props.edge?.key === look.key
                    ? { onEdge: props.edge.onEdge }
                    : {})}
                />
              );
            })}
            {props.add === undefined ? null : <SwiftAddPill add={props.add} />}
          </HStack>
        </GlassEffectContainer>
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
  return (
    <View>
      <NativeHost minHeight={theme.size.hit} matchContents={{ vertical: true }}>
        <Row
          horizontalArrangement={{ spacedBy: theme.spacing[2] }}
          verticalAlignment="center"
          modifiers={[
            // The row is as wide as the bar, so its pills start at its start and scroll inside it.
            fillMaxWidth(),
            horizontalScroll(),
            composePadding(props.margin, 0, fade, 0),
            semantics({ contentDescription: props.accessibilityLabel }),
          ]}
        >
          {props.items.map((item: r<ChipBarItem>) => {
            const look = itemLook(item, props);
            return <ComposeChipPart key={look.key} look={look} />;
          })}
          {props.add === undefined ? null : (
            <ComposeAddPill add={props.add} icon={plus} />
          )}
        </Row>
      </NativeHost>
      <TrailingFade
        fill={surface.fill}
        length={fade}
        band={theme.spacing[0.5]}
      />
    </View>
  );
}

/**
 * The room of a `ChipBar` before its pills are known (C146): a row of the bar's own height (the pill's on iOS, the touch
 * target's on Android) that draws nothing. It never draws placeholder pills: how many Spaces a person has is not known,
 * and a placeholder for each would promise a number of them. The pills that are known are drawn at once by the bar, their
 * late counts as `count: "pending"`, so the bar's room is held and nothing under it moves when the rest arrive.
 */
export function ChipBarSkeleton() {
  const theme = useTheme();
  return (
    <View
      {...HIDDEN}
      style={{
        height:
          theme.platform === "ios" ? theme.size.control.chip : theme.size.hit,
      }}
    />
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
