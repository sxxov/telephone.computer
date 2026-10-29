import type { ReactNode } from "react";
import { View } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { haptic } from "../../../lib/platform/haptic";
import type { PlatformName } from "../../../lib/platform/text";
import { HIDDEN } from "../../primitives/a11y";
import { Icon } from "../../primitives/Icon";
import { CONVERSATION } from "../../theme/conversation";
import { useTheme } from "../../theme/useTheme";
import { swipeOffset, swipeProgress, swipeReplies } from "./gestures";
import { SwipeEdgeContext } from "./swipeEdge";

const { swipe } = CONVERSATION;

/** The tick, as a plain function the gesture's worklet hands to the JavaScript thread. */
function tick(platform: PlatformName): void {
  void haptic.swipeTick(platform);
}

export type SwipeToReplyProps = {
  /** The message can be replied to; otherwise the row does not move. */
  enabled: boolean;
  onReply: () => void;
  children: ReactNode;
};

/**
 * Swipe to reply (C137), as WhatsApp does: a drag right moves the message
 * with the finger and brings the Reply symbol in behind it; crossing the reply
 * distance plays a haptic, and letting go past it starts the reply. The
 * message springs back either way. The arrow stands beside the message, a gap to the left of its leading edge, and travels with it
 * (C151, as WhatsApp's does), so an own message's arrow is by its own left side, never at the row's far left. A drag that runs up or down is the
 * timeline's scroll, and a drag left does nothing. The gesture and the motion
 * run on the UI thread; only the haptic and the reply cross to JavaScript.
 */
export function SwipeToReply(props: r<SwipeToReplyProps>) {
  const theme = useTheme();
  const x = useSharedValue(0);
  const crossed = useSharedValue(false);
  const edge = useSharedValue(0);
  const { platform } = theme;
  const { onReply } = props;
  const pan = usePanGesture({
    enabled: props.enabled,
    activeOffsetX: swipe.startX,
    failOffsetY: [-swipe.failY, swipe.failY],
    onUpdate: (event) => {
      "worklet";
      x.set(swipeOffset(event.translationX));
      const reaches = swipeReplies(event.translationX);
      if (reaches && !crossed.get()) scheduleOnRN(tick, platform);
      crossed.set(reaches);
    },
    onDeactivate: (event) => {
      "worklet";
      if (!event.canceled && swipeReplies(event.translationX))
        scheduleOnRN(onReply);
      crossed.set(false);
      x.set(withSpring(0));
    },
  });
  const moved = useAnimatedStyle(() => ({
    transform: [{ translateX: x.get() }],
  }));
  const symbol = useAnimatedStyle(() => {
    const progress = swipeProgress(x.get());
    const from = swipe.symbolFrom;
    return {
      left: edge.get() + x.get() - swipe.symbolSlot - swipe.symbolGap,
      opacity: progress,
      transform: [{ scale: from + (1 - from) * progress }],
    };
  });
  return (
    <GestureDetector gesture={pan}>
      <View>
        <Animated.View
          {...HIDDEN}
          pointerEvents="none"
          style={[
            {
              position: "absolute",
              top: 0,
              bottom: 0,
              width: swipe.symbolSlot,
              alignItems: "center",
              justifyContent: "center",
            },
            symbol,
          ]}
        >
          <Icon name="reply" size="iconButton" tone="secondary" />
        </Animated.View>
        <SwipeEdgeContext value={edge}>
          <Animated.View style={moved}>{props.children}</Animated.View>
        </SwipeEdgeContext>
      </View>
    </GestureDetector>
  );
}
