import { useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, View } from "react-native";
import { MOTION_ROLES } from "../theme/motion";

type RevealProps = {
  /** The content has arrived. */
  ready: boolean;
  /** The placeholder, the component's own `.Skeleton`: the same size as the content by construction. */
  skeleton: ReactNode;
  /** The content; it is drawn only once `ready`. */
  children: ReactNode;
};

/** `skeleton` until the content arrives, `fading` while one replaces the other, `content` after. */
type Phase = "skeleton" | "fading" | "content";

/**
 * Content replacing its skeleton (OWN-6, T13): a cross-fade in place, about
 * 200 ms, with no change of position, size or scale: the skeleton fades out
 * over the content as it fades in, in the same box. One replacement per
 * element, skeleton to final, never skeleton to partial to final. Content that
 * is there at first paint (it came from local data) is drawn at once, with no
 * fade. Reduce Motion keeps the same fade: a fade is what it asks for.
 */
export function Reveal(props: r<RevealProps>) {
  const waited = useRef(!props.ready);
  const fade = useRef(new Animated.Value(0));
  const [phase, setPhase] = useState<Phase>(
    props.ready ? "content" : "skeleton",
  );
  useEffect(() => {
    if (!props.ready) {
      waited.current = true;
      setPhase("skeleton");
      return;
    }
    if (!waited.current) {
      setPhase("content");
      return;
    }
    fade.current.setValue(0);
    setPhase("fading");
  }, [props.ready]);
  // The fade starts once the views that fade are mounted, two frames after the commit that brings them: a native-driven
  // animation started before them (in the effect that asks for the phase) runs on nothing, and when the views attach after a
  // JS thread busy for longer than the fade the content is already whole: the changed row of a launch cut in in one frame.
  useEffect(() => {
    if (phase !== "fading") return undefined;
    const timer = setTimeout(() => {
      Animated.timing(fade.current, {
        toValue: 1,
        duration: MOTION_ROLES.loading.reveal,
        useNativeDriver: true,
      }).start(() => {
        waited.current = false;
        setPhase("content");
      });
    }, MOTION_ROLES.loading.nativeStart);
    return () => clearTimeout(timer);
  }, [phase]);
  // One tree throughout, so the content is never remounted when the fade ends.
  return (
    <View>
      {phase === "skeleton" ? props.skeleton : null}
      {phase === "skeleton" ? null : (
        <Animated.View
          style={{ opacity: phase === "fading" ? fade.current : 1 }}
        >
          {props.children}
        </Animated.View>
      )}
      {phase === "fading" ? (
        <Animated.View
          pointerEvents="none"
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            opacity: fade.current.interpolate({
              inputRange: [0, 1],
              outputRange: [1, 0],
            }),
          }}
        >
          {props.skeleton}
        </Animated.View>
      ) : null}
    </View>
  );
}
