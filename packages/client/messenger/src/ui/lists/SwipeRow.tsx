import { useRef, type ReactNode } from "react";
import {
  Animated,
  PanResponder,
  Pressable,
  View,
  type ColorValue,
  type GestureResponderEvent,
  type PanResponderGestureState,
} from "react-native";
import type { IconName } from "../icons";
import { Icon } from "../primitives/Icon";
import { Text } from "../primitives/Text";
import type { ActionTone } from "../primitives/vocabulary";
import { swipeActionWidth } from "../theme/rows";
import { useTheme } from "../theme/useTheme";

/** An action a swipe across the row shows. */
export type SwipeAction = {
  key: string;
  label: string;
  icon: IconName;
  tone?: ActionTone;
  onPress: () => void;
};

/** How far a finger moves sideways before the row follows it, rather than the list scrolling. */
const SLOP = 8;

/** The actions in their order from the row's end: a destructive one last, at the edge, as the system puts it. */
export function swipeOrder(
  actions: readonly r<SwipeAction>[],
): readonly r<SwipeAction>[] {
  return [
    ...actions.filter(
      (action: r<SwipeAction>) => action.tone !== "destructive",
    ),
    ...actions.filter(
      (action: r<SwipeAction>) => action.tone === "destructive",
    ),
  ];
}

type Gesture = r<GestureResponderEvent>;
type Move = r<PanResponderGestureState>;

/**
 * One action under the row: a solid fill, the accent or the destructive fill,
 * with its glyph and label in the ink that fill carries (white on iOS's deep
 * red in both appearances, AD4-7).
 */
function ActionButton(props: r<{ action: SwipeAction; onPress: () => void }>) {
  const theme = useTheme();
  const { action } = props;
  const destructive = action.tone === "destructive";
  const ink = destructive ? "onDestructive" : "onAccent";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={action.label}
      onPress={props.onPress}
      style={{
        width: swipeActionWidth(theme),
        alignItems: "center",
        justifyContent: "center",
        gap: theme.spacing[1],
        backgroundColor: destructive
          ? theme.color.status.destructiveFill
          : theme.color.accent.fill,
      }}
    >
      <Icon name={action.icon} size="row" tone={ink} />
      <Text textStyle="caption" tone={ink} lines={1}>
        {action.label}
      </Text>
    </Pressable>
  );
}

/**
 * A row that a swipe from its trailing edge opens onto its actions, on both
 * platforms. The row follows the finger; let go past half way and it stays
 * open, else it closes. Pressing an action closes the row and runs it. The
 * row's content is drawn on `fill`, so the actions show only as it moves.
 * A screen reader reaches the same actions as the row's custom actions.
 */
export function SwipeRow(
  props: r<{
    actions: readonly SwipeAction[];
    fill: ColorValue;
    children: ReactNode;
  }>,
) {
  const theme = useTheme();
  const ordered = swipeOrder(props.actions);
  const width = swipeActionWidth(theme) * ordered.length;
  const offset = useRef(new Animated.Value(0)).current;
  const open = useRef(false);
  const settle = (to: number) => {
    open.current = to !== 0;
    Animated.spring(offset, { toValue: to, useNativeDriver: true }).start();
  };
  const from = () => (open.current ? -width : 0);
  const responder = PanResponder.create({
    onMoveShouldSetPanResponder: (_event: Gesture, move: Move) =>
      Math.abs(move.dx) > SLOP && Math.abs(move.dx) > 2 * Math.abs(move.dy),
    onPanResponderMove: (_event: Gesture, move: Move) => {
      offset.setValue(Math.min(0, Math.max(-width, from() + move.dx)));
    },
    onPanResponderRelease: (_event: Gesture, move: Move) => {
      settle(from() + move.dx < -width / 2 ? -width : 0);
    },
    onPanResponderTerminate: () => settle(0),
  });
  return (
    <View style={{ overflow: "hidden" }}>
      <View
        style={{
          position: "absolute",
          top: 0,
          right: 0,
          bottom: 0,
          flexDirection: "row",
        }}
      >
        {ordered.map((action: r<SwipeAction>) => (
          <ActionButton
            key={action.key}
            action={action}
            onPress={() => {
              settle(0);
              action.onPress();
            }}
          />
        ))}
      </View>
      <Animated.View
        style={{
          backgroundColor: props.fill,
          transform: [{ translateX: offset }],
        }}
        {...responder.panHandlers}
      >
        {props.children}
      </Animated.View>
    </View>
  );
}
