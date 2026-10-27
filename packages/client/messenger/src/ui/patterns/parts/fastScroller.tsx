import { useRef, useState } from "react";
import {
  Animated,
  PanResponder,
  View,
  type LayoutChangeEvent,
} from "react-native";
import { Text } from "../../primitives/Text";
import { PATTERN_ROLES } from "../../theme/patterns";
import { useTheme } from "../../theme/useTheme";

const THUMB = PATTERN_ROLES.fastScrollThumb;
const BUBBLE = PATTERN_ROLES.fastScrollBubble;

export type FastScrollerProps = {
  /** How far the list is scrolled, from 0 (top) to 1 (end); the thumb follows it. */
  progress: Animated.Value;
  /** The letter of the list at a share of its length, for the bubble. */
  letterAt: (share: number) => string | null;
  /** The thumb was dragged to a share of the track: the list goes to that share. */
  onScrub: (share: number) => void;
};

/** A share of a length, kept between 0 and 1. */
function shareOf(y: number, length: number): number {
  return length <= 0 ? 0 : Math.min(1, Math.max(0, y / length));
}

/**
 * Android's fast scroller for a long list grouped by letter (AD0-102, in
 * place of iOS's A–Z index): Material's thumb at the list's right edge,
 * following the scroll, and while it is dragged a bubble with the letter
 * of the part of the list under it, which the list jumps to. The track is
 * a 48 dp target; a screen reader finds it as one adjustable element.
 */
export function FastScroller(props: r<FastScrollerProps>) {
  const theme = useTheme();
  const [length, setLength] = useState(0);
  const [letter, setLetter] = useState<string | null>(null);
  const latest = useRef({ props, length });
  latest.current = { props, length };
  const at = (y: number) => {
    const share = shareOf(y, latest.current.length);
    setLetter(latest.current.props.letterAt(share));
    latest.current.props.onScrub(share);
  };
  const responder = (useRef<ReturnType<typeof PanResponder.create> | null>(
    null,
  ).current ??= PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: (event) => at(event.nativeEvent.locationY),
    onPanResponderMove: (event) => at(event.nativeEvent.locationY),
    onPanResponderRelease: () => setLetter(null),
    onPanResponderTerminate: () => setLetter(null),
  }));
  const travel = Math.max(0, length - THUMB.height);
  const offset = props.progress.interpolate({
    inputRange: [0, 1],
    outputRange: [0, travel],
  });
  return (
    <View
      {...responder.panHandlers}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel="Jump to letter"
      onLayout={(event: r<LayoutChangeEvent>) =>
        setLength(event.nativeEvent.layout.height)
      }
      style={{ flex: 1, width: theme.size.hit, alignItems: "flex-end" }}
    >
      <Animated.View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: theme.spacing[3],
          paddingRight: theme.spacing[1],
          transform: [{ translateY: offset }],
        }}
      >
        {letter === null ? null : (
          <View
            style={{
              width: BUBBLE,
              height: BUBBLE,
              borderRadius: theme.radius.control,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: theme.color.state.selected,
            }}
          >
            <Text textStyle="heading">{letter}</Text>
          </View>
        )}
        <View
          style={{
            width: THUMB.width,
            height: THUMB.height,
            borderRadius: theme.radius.control,
            backgroundColor:
              letter === null
                ? theme.color.text.tertiary
                : theme.color.accent.fill,
          }}
        />
      </Animated.View>
    </View>
  );
}
