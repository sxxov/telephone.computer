import { useMemo } from "react";
import { Animated } from "react-native";
import { useAnnounce } from "../../hooks/useAnnounce";
import type { Action } from "../../primitives/vocabulary";
import { GlassNotice } from "./GlassNotice";
import { useCapsuleMotion } from "./SnackbarCapsule";

/**
 * iOS's standing notice: `GlassNotice` centred in the page's flow, rising and
 * fading in as the overlay capsule does; VoiceOver reads it when it appears. A
 * press runs the action and leaves the notice up: it ends when the thing it
 * tells does.
 */
export function InlineSnackbarIos(
  props: r<{ text: string; action?: r<Action> }>,
) {
  const message = useMemo(() => ({ text: props.text }), [props.text]);
  const { style } = useCapsuleMotion(message);
  useAnnounce(props.text);
  return (
    <Animated.View style={[{ alignItems: "center" }, style]}>
      <GlassNotice
        text={props.text}
        {...(props.action === undefined ? {} : { action: props.action })}
        onAction={() => props.action?.onPress()}
      />
    </Animated.View>
  );
}
