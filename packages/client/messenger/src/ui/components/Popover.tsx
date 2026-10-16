import { useEffect, useRef, type ReactNode } from "react";
import {
  AccessibilityInfo,
  Animated,
  Easing,
  useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "../theme/useTheme";
import {
  ARROW_HEIGHT,
  ARROW_WIDTH,
  PopoverFrame,
  type PopoverMotion,
} from "./PopoverFrame";
import { placePopover, type Rect } from "./popoverPlacement";

/** How long the entrance takes, and how small it starts: the iOS popover scales in quickly; Material's menu starts larger. */
const IOS_ENTRANCE = { ms: 180, from: 0.6 };
const ANDROID_ENTRANCE = { ms: 150, from: 0.8 };

/** The room kept to the window's edges, and between the anchor and the popover. */
const MARGIN = 12;
const GAP = 4;
/** A popover this short still opens below; less room puts it above the anchor. */
const MIN_HEIGHT = 120;
const DEFAULT_WIDTH = 300;

export type PopoverProps = {
  visible: boolean;
  /** What it points at, in window coordinates (`useAnchor`); null until it is measured. */
  anchor: Rect | null;
  onClose: () => void;
  /** Names the popover for screen readers: "Message memories". */
  label: string;
  width?: number;
  children: ReactNode;
};

/**
 * The entrance: opacity and scale run together from the arrow's tip. A person
 * who asked the system to reduce motion gets the popover at once.
 */
function useEntrance(active: boolean, entrance: r<typeof IOS_ENTRANCE>) {
  const progress = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!active) {
      progress.setValue(0);
      return;
    }
    let running: Animated.CompositeAnimation | null = null;
    let cancelled = false;
    void AccessibilityInfo.isReduceMotionEnabled().then((reduced: boolean) => {
      if (cancelled) return;
      if (reduced) {
        progress.setValue(1);
        return;
      }
      running = Animated.timing(progress, {
        toValue: 1,
        duration: entrance.ms,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      });
      running.start();
    });
    return () => {
      cancelled = true;
      running?.stop();
    };
  }, [active, progress, entrance.ms]);
  const motion: PopoverMotion = {
    opacity: progress,
    scale: progress.interpolate({
      inputRange: [0, 1],
      outputRange: [entrance.from, 1],
    }),
  };
  return motion;
}

/**
 * A popover anchored on an element: an Apple-style popover on iOS (glass, with
 * an arrow pointing at the element, scaling in from the arrow) and a Material 3
 * popup on Android. It closes on a tap outside it. Content is whatever the
 * screen puts in it; the primitive never styles it.
 */
export function Popover(props: r<PopoverProps>) {
  const theme = useTheme();
  const window = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const ios = theme.platform === "ios";
  const open = props.visible && props.anchor !== null;
  const motion = useEntrance(open, ios ? IOS_ENTRANCE : ANDROID_ENTRANCE);
  if (!open || props.anchor === null) return null;
  const placement = placePopover({
    anchor: props.anchor,
    window,
    insets,
    width: props.width ?? DEFAULT_WIDTH,
    margin: MARGIN,
    gap: GAP,
    arrowHeight: ios ? ARROW_HEIGHT : 0,
    arrowWidth: ios ? ARROW_WIDTH : 0,
    radius: theme.radius.card,
    minHeight: MIN_HEIGHT,
  });
  return (
    <PopoverFrame
      placement={placement}
      motion={motion}
      label={props.label}
      onClose={props.onClose}
    >
      {props.children}
    </PopoverFrame>
  );
}
