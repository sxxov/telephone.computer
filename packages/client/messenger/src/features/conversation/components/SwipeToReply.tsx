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
import { HIDDEN } from "../../../ui/components/a11y";
import { Icon } from "../../../ui/components/Icon";
import { useTheme } from "../../../ui/theme/useTheme";
import { SWIPE_REPLY_AT } from "../../../limits";
import { swipeOffset, swipeProgress, swipeReplies } from "../gestures";

/** A drag starts to swipe once it has moved this far right, and fails once it has moved this far up or down (a scroll). */
const START_X = 12;
const FAIL_Y = 10;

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
 * message springs back either way. A drag that runs up or down is the
 * timeline's scroll, and a drag left does nothing. The gesture and the motion
 * run on the UI thread; only the haptic and the reply cross to JavaScript.
 */
export function SwipeToReply(props: r<SwipeToReplyProps>) {
  const theme = useTheme();
  const x = useSharedValue(0);
  const crossed = useSharedValue(false);
  const { platform } = theme;
  const { onReply } = props;
  const pan = usePanGesture({
    enabled: props.enabled,
    activeOffsetX: START_X,
    failOffsetY: [-FAIL_Y, FAIL_Y],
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
    return { opacity: progress, transform: [{ scale: 0.6 + 0.4 * progress }] };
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
              left: 0,
              top: 0,
              bottom: 0,
              width: SWIPE_REPLY_AT,
              alignItems: "center",
              justifyContent: "center",
            },
            symbol,
          ]}
        >
          <Icon name="reply" size={22} color="mutedForeground" />
        </Animated.View>
        <Animated.View style={moved}>{props.children}</Animated.View>
      </View>
    </GestureDetector>
  );
}
