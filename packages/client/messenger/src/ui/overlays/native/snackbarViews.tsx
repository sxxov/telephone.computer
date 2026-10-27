import {
  Host,
  Snackbar as ComposeSnackbar,
  SnackbarHost as ComposeSnackbarHost,
  type SnackbarHostRef,
} from "@expo/ui/jetpack-compose";
import * as Sentry from "@sentry/react-native";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { systemTimers, type Timers } from "../../../timers";
import { NOTICE } from "../../theme/notice";
import { useTheme } from "../../theme/useTheme";
import type { SnackbarMessage } from "../snackbar";
import { SnackbarCapsule } from "./SnackbarCapsule";

/** How long a message stays: long enough to read, and longer when it offers an action (Material's long duration). */
const SHOWN_MS = 4000;
const SHOWN_WITH_ACTION_MS = 10000;

type MessageProps = {
  /** The message on screen, a new object for each `notify`; null for none. */
  message: r<SnackbarMessage> | null;
  /** How far above the window's bottom edge the snackbar rests: clear of the system's bar, a screen's own bottom bar and the keyboard (`snackbarBottom`). */
  bottom: number;
  /** The message went away by itself or by its action. */
  onGone: () => void;
};

/**
 * Android (OWN-1, T17): Material 3's snackbar with its action, from a Compose
 * `SnackbarHost` mounted once and kept, on the inverse surface (neutral grey,
 * never the primary fill of the buttons beside it), the action in M3's inverse
 * primary. It stands on the page's 16 dp margins with no shadow: the native
 * view keeps M3's own 12 dp around the notice and draws its shadow in it, so the
 * host is wider and taller than the notice by that room and cropped to it
 * (`NOTICE.android.ring`). The host binds `showSnackbar` only once Compose has
 * composed it, so a message waits for the host's first layout: asking before
 * that is what failed with "No handler registered" (UL-04). A failure to show is
 * reported, never thrown.
 */
export function AndroidSnackbar(props: r<MessageProps>) {
  const theme = useTheme();
  const { color } = theme;
  const { ring } = NOTICE.android;
  const host = useRef<SnackbarHostRef>(null);
  const [ready, setReady] = useState(false);
  // The Compose content's height, M3's room included: 0 while no snackbar is up.
  const [content, setContent] = useState(0);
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
    <View
      pointerEvents="box-none"
      style={{
        position: "absolute",
        left: theme.spacing[4],
        right: theme.spacing[4],
        bottom: props.bottom,
        height: Math.max(0, content - 2 * ring),
        overflow: "hidden",
      }}
    >
      <Host
        colorScheme={theme.scheme}
        seedColor={theme.seed}
        matchContents={{ vertical: true }}
        onLayoutContent={(event) => {
          setContent(event.nativeEvent.height);
          setReady(true);
        }}
        pointerEvents="box-none"
        style={{ position: "absolute", left: -ring, right: -ring, top: -ring }}
      >
        <ComposeSnackbarHost ref={host}>
          <ComposeSnackbar
            containerColor={color.inverse.surface}
            contentColor={color.inverse.onSurface}
            actionContentColor={color.inverse.action}
            dismissActionContentColor={color.inverse.onSurface}
          />
        </ComposeSnackbarHost>
      </Host>
    </View>
  );
}

/**
 * iOS (OWN-1, T17): the same message as a glass capsule over the bottom edge,
 * the system's Liquid Glass, never a black slab; its action is a button at its
 * end. It goes after a while, sooner without an action; VoiceOver reads it
 * when it appears. `timers` are the system's unless a test passes its own clock.
 */
export function IosSnackbar(props: r<MessageProps & { timers?: Timers }>) {
  const { message, onGone } = props;
  const timers = props.timers ?? systemTimers;
  useEffect(() => {
    if (message === null) return undefined;
    const shown =
      message.action === undefined ? SHOWN_MS : SHOWN_WITH_ACTION_MS;
    return timers.after(shown, onGone);
  }, [message]);
  return (
    <SnackbarCapsule
      message={message}
      bottom={props.bottom}
      onAction={(action: r<NonNullable<SnackbarMessage["action"]>>) => {
        action.onPress();
        onGone();
      }}
    />
  );
}
