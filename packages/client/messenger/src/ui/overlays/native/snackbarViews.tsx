import {
  Host,
  Snackbar as ComposeSnackbar,
  SnackbarHost as ComposeSnackbarHost,
  type SnackbarHostRef,
} from "@expo/ui/jetpack-compose";
import * as Sentry from "@sentry/react-native";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { systemTimers, type Timers } from "../../../timers";
import { Stack } from "../../primitives/Stack";
import { Text } from "../../primitives/Text";
import { Touchable } from "../../primitives/Touchable";
import { useTheme } from "../../theme/useTheme";
import type { SnackbarMessage } from "../snackbar";

/** How long a message stays: long enough to read, and longer when it offers an action (Material's long duration). */
const SHOWN_MS = 4000;
const SHOWN_WITH_ACTION_MS = 10000;

type MessageProps = {
  /** The message on screen, a new object for each `notify`; null for none. */
  message: r<SnackbarMessage> | null;
  /** How far a screen's own bottom bar reaches up from the window's edge: the snackbar rests above it, and above the system's bar at least. */
  lift: number;
  /** The message went away by itself or by its action. */
  onGone: () => void;
};

/**
 * Android: Material 3's snackbar on the inverse surface (the neutral accent),
 * with its action, from a Compose `SnackbarHost` mounted once and kept, over
 * the navigation bar. The host binds `showSnackbar` only once Compose has
 * composed it, so a message waits for the host's first layout: asking
 * before that is what failed with "No handler registered" (UL-04). A
 * failure to show is reported, never thrown.
 */
export function AndroidSnackbar(props: r<MessageProps>) {
  const theme = useTheme();
  const { color } = theme;
  const insets = useSafeAreaInsets();
  const host = useRef<SnackbarHostRef>(null);
  const [ready, setReady] = useState(false);
  const { message, onGone } = props;
  useEffect(() => {
    const shown = host.current;
    if (!ready || message === null || shown === null) return;
    const { action } = message;
    shown
      .showSnackbar({
        message: message.text,
        ...(action === undefined ? {} : { actionLabel: action.label }),
        duration: "long",
      })
      .then((result) => {
        if (result === "actionPerformed") action?.onPress();
        onGone();
      })
      .catch((error: unknown) => {
        Sentry.captureException(error);
      });
  }, [ready, message]);
  return (
    <Host
      colorScheme={theme.scheme}
      seedColor={theme.seed}
      matchContents={{ vertical: true }}
      onLayoutContent={() => setReady(true)}
      pointerEvents="box-none"
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: Math.max(insets.bottom, props.lift),
      }}
    >
      <ComposeSnackbarHost ref={host}>
        <ComposeSnackbar
          containerColor={color.accent.fill}
          contentColor={color.text.onAccent}
          actionContentColor={color.text.onAccent}
          dismissActionContentColor={color.text.onAccent}
        />
      </ComposeSnackbarHost>
    </Host>
  );
}

/**
 * iOS: the same message as a capsule over the bottom edge, on the inverse
 * surface as Android's, with its action as a button at its end (the kit
 * Snackbar dropped it, AP-23). It goes after a while, sooner without an
 * action; VoiceOver reads it when it appears. `timers` are the system's
 * unless a test passes its own clock.
 */
export function IosSnackbar(props: r<MessageProps & { timers?: Timers }>) {
  const { color, radius } = useTheme();
  const insets = useSafeAreaInsets();
  const { message, onGone } = props;
  const timers = props.timers ?? systemTimers;
  useEffect(() => {
    if (message === null) return undefined;
    const shown =
      message.action === undefined ? SHOWN_MS : SHOWN_WITH_ACTION_MS;
    return timers.after(shown, onGone);
  }, [message]);
  if (message === null) return null;
  const { action } = message;
  return (
    <View
      pointerEvents="box-none"
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: Math.max(insets.bottom, props.lift),
        alignItems: "center",
      }}
    >
      <View
        accessibilityLiveRegion="polite"
        accessibilityRole="alert"
        style={{
          backgroundColor: color.accent.fill,
          borderRadius: radius.control,
        }}
      >
        <Stack
          direction="horizontal"
          gap="item"
          align="center"
          padding={{ horizontal: "section", vertical: "item" }}
        >
          <Text textStyle="supporting" tone="onAccent">
            {message.text}
          </Text>
          {action === undefined ? null : (
            <Touchable
              onPress={() => {
                action.onPress();
                onGone();
              }}
            >
              <Text textStyle="smallButton" tone="onAccent" strong>
                {action.label}
              </Text>
            </Touchable>
          )}
        </Stack>
      </View>
    </View>
  );
}
