import {
  Button as SwiftButton,
  GlassEffectContainer,
  HStack,
  Host,
  Text as SwiftText,
} from "@expo/ui/swift-ui";
import {
  buttonStyle,
  font,
  foregroundStyle,
  frame,
  glassEffect,
  padding,
} from "@expo/ui/swift-ui/modifiers";
import { useEffect, useRef, useState } from "react";
import { Animated, useWindowDimensions } from "react-native";
import { useAnnounce } from "../../hooks/useAnnounce";
import { useReducedMotion } from "../../hooks/useReducedMotion";
import { MOTION_ROLES, physics } from "../../theme/motion";
import { nativeFont } from "../../theme/typeStyles";
import { useTheme } from "../../theme/useTheme";
import type { SnackbarMessage } from "../snackbar";

/** How far the capsule rises as it comes in, and how small it is as it goes. */
const RISE = 12;
const GONE_SCALE = 0.96;
/** How long the exit takes: the effects spring settles in about this. */
const EXIT_MS = 160;

type Action = NonNullable<SnackbarMessage["action"]>;

/**
 * The capsule's enter and exit (OWN-1): it rises 12 pt and fades in on the
 * spatial default spring, and fades out with a slight shrink. Reduce Motion:
 * a 200 ms cross-fade with no travel. The message is held while it leaves.
 */
function useCapsuleMotion(message: r<SnackbarMessage> | null) {
  const reduced = useReducedMotion();
  const [held, setHeld] = useState(message);
  const progress = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (message !== null) {
      setHeld(message);
      progress.setValue(0);
      const enter =
        reduced.current === true
          ? Animated.timing(progress, {
              toValue: 1,
              duration: MOTION_ROLES.duration.fade,
              useNativeDriver: true,
            })
          : Animated.spring(progress, {
              toValue: 1,
              useNativeDriver: true,
              ...physics(MOTION_ROLES.spatial.default),
            });
      enter.start();
      return undefined;
    }
    Animated.timing(progress, {
      toValue: 0,
      duration: reduced.current === true ? MOTION_ROLES.duration.fade : EXIT_MS,
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished) setHeld(null);
    });
    return undefined;
  }, [message]);
  const still = reduced.current === true;
  return {
    held,
    style: {
      opacity: progress,
      transform: [
        {
          translateY: progress.interpolate({
            inputRange: [0, 1],
            outputRange: [still ? 0 : RISE, 0],
          }),
        },
        {
          scale: progress.interpolate({
            inputRange: [0, 1],
            outputRange: [still ? 1 : GONE_SCALE, 1],
          }),
        },
      ],
    },
  };
}

/**
 * The iOS notice: one regular-glass capsule that hugs its words, centred, at
 * most the width between the page's margins, 44 pt tall. The words are the
 * body in the label colour; the action, when there is one, is a semibold
 * label at the end, never an accent fill. The system draws the glass, over
 * the page's soft bottom edge, so no crisp text reads through it.
 */
export function SnackbarCapsule(
  props: r<{
    message: r<SnackbarMessage> | null;
    bottom: number;
    onAction: (action: r<Action>) => void;
  }>,
) {
  const theme = useTheme();
  const window = useWindowDimensions();
  const { held, style } = useCapsuleMotion(props.message);
  useAnnounce(props.message?.text);
  if (held === null) return null;
  const { action } = held;
  const words = font(nativeFont("body", "ios"));
  return (
    <Animated.View
      pointerEvents="box-none"
      style={[
        {
          position: "absolute",
          left: 0,
          right: 0,
          bottom: props.bottom,
          alignItems: "center",
        },
        style,
      ]}
    >
      <Host colorScheme={theme.scheme} matchContents pointerEvents="box-none">
        <GlassEffectContainer spacing={theme.layout.item}>
          <HStack
            spacing={theme.spacing[4]}
            modifiers={[
              padding({ horizontal: theme.spacing[4] }),
              frame({
                minHeight: theme.size.hit,
                maxWidth: window.width - 2 * theme.spacing[4],
              }),
              glassEffect({ glass: { variant: "regular" }, shape: "capsule" }),
            ]}
          >
            <SwiftText
              modifiers={[words, foregroundStyle(theme.color.text.primary)]}
            >
              {held.text}
            </SwiftText>
            {action === undefined ? null : (
              <SwiftButton
                onPress={() => props.onAction(action)}
                modifiers={[buttonStyle("plain")]}
              >
                <SwiftText
                  modifiers={[
                    font(nativeFont("button", "ios", { strong: true })),
                    foregroundStyle(theme.color.text.primary),
                  ]}
                >
                  {action.label}
                </SwiftText>
              </SwiftButton>
            )}
          </HStack>
        </GlassEffectContainer>
      </Host>
    </Animated.View>
  );
}
