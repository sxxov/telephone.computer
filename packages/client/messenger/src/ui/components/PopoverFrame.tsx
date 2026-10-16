import type { ReactNode } from "react";
import { Animated, Modal, Pressable, ScrollView, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { useTheme } from "../theme/useTheme";
import { HIDDEN } from "./a11y";
import { GlassSurface } from "./GlassSurface";
import type { Placement } from "./popoverPlacement";

/** The iOS arrow: a small triangle that points at the anchor. */
export const ARROW_WIDTH = 20;
export const ARROW_HEIGHT = 9;

type Motion = Animated.Value | Animated.AnimatedInterpolation<number> | number;

/** What the entrance animates; plain numbers draw it settled. */
export type PopoverMotion = { opacity: Motion; scale: Motion };

export type PopoverFrameProps = {
  placement: Placement;
  motion: PopoverMotion;
  /** Names the popover for screen readers: "Message memories". */
  label: string;
  onClose: () => void;
  children: ReactNode;
};

/** The arrow's path: a triangle whose tip is at the top (below the anchor) or the bottom. */
function arrowPath(side: Placement["side"]): string {
  const tip = side === "below" ? 0 : ARROW_HEIGHT;
  const base = side === "below" ? ARROW_HEIGHT : 0;
  return `M0 ${String(base)} L${String(ARROW_WIDTH / 2)} ${String(tip)} L${String(ARROW_WIDTH)} ${String(base)} Z`;
}

function Arrow(props: r<{ placement: Placement }>) {
  const theme = useTheme();
  const fill = theme.colors.surfaceSheet;
  return (
    <View
      {...HIDDEN}
      style={{
        marginLeft: props.placement.arrowX - ARROW_WIDTH / 2,
        width: ARROW_WIDTH,
        height: ARROW_HEIGHT,
      }}
    >
      <Svg width={ARROW_WIDTH} height={ARROW_HEIGHT}>
        <Path
          d={arrowPath(props.placement.side)}
          fill={fill}
          stroke={fill}
          strokeWidth={2}
          strokeLinejoin="round"
        />
      </Svg>
    </View>
  );
}

/**
 * The popover as it is drawn: a modal window with a clear catcher behind a
 * surface that scales in from the arrow's tip. iOS draws the glass sheet with
 * an arrow pointing at the anchor; Android draws a Material 3 popup, which
 * scales from the anchor's edge and has no arrow. Tapping outside, the back
 * button and VoiceOver's escape gesture close it. It draws no shadow.
 */
export function PopoverFrame(props: r<PopoverFrameProps>) {
  const theme = useTheme();
  const { placement } = props;
  const ios = theme.platform === "ios";
  const below = placement.side === "below";
  const body = (
    <GlassSurface tone="sheet" radius={theme.radius.card}>
      <ScrollView
        bounces={false}
        style={{ maxHeight: placement.maxHeight }}
        contentContainerStyle={{ padding: theme.space.xs }}
      >
        {props.children}
      </ScrollView>
    </GlassSurface>
  );
  return (
    <Modal
      transparent
      visible
      animationType="none"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={props.onClose}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Close ${props.label}`}
        onPress={props.onClose}
        style={{ flex: 1 }}
      />
      <Animated.View
        accessibilityViewIsModal
        accessibilityLabel={props.label}
        onAccessibilityEscape={props.onClose}
        style={{
          position: "absolute",
          left: placement.left,
          width: placement.width,
          ...(below ? { top: placement.edge } : { bottom: placement.edge }),
          opacity: props.motion.opacity,
          transform: [{ scale: props.motion.scale }],
          transformOrigin: [placement.anchorX, below ? 0 : "100%", 0],
        }}
      >
        {ios && below && <Arrow placement={placement} />}
        {body}
        {ios && !below && <Arrow placement={placement} />}
      </Animated.View>
    </Modal>
  );
}
