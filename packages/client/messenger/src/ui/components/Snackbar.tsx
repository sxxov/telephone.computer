import {
  Host,
  Snackbar as ComposeSnackbar,
  SnackbarHost,
  type SnackbarHostRef,
} from "@expo/ui/jetpack-compose";
import { useEffect, useRef } from "react";
import { View } from "react-native";
import { useTheme } from "../theme/useTheme";
import { Text } from "./Text";

export type SnackbarProps = {
  /** The message to show; each new message shows once. Null shows nothing. */
  message: string | null;
  /** One short action, such as Undo. */
  action?: { label: string; onPress: () => void };
  /** Stays up until the person acts or dismisses it, in place of the long timeout. */
  persistent?: boolean;
};

/**
 * A short message about something that just happened, at the bottom of the
 * screen. Android: Material 3's snackbar (the inverse surface, which is the
 * neutral accent here, with its action and timeout). iOS: a quiet capsule
 * above the bottom edge, as the system's own banners read; the action stays a
 * screen's button there.
 */
export function Snackbar(props: r<SnackbarProps>) {
  const theme = useTheme();
  const host = useRef<SnackbarHostRef>(null);
  const { message, action } = props;
  useEffect(() => {
    if (theme.platform !== "android" || message === null) return;
    void host.current
      ?.showSnackbar({
        message,
        ...(action === undefined ? {} : { actionLabel: action.label }),
        duration: props.persistent === true ? "indefinite" : "long",
        withDismissAction: props.persistent === true,
      })
      .then((result) => {
        if (result === "actionPerformed") action?.onPress();
      });
  }, [message]);
  if (theme.platform === "android")
    return (
      <Host
        colorScheme={theme.scheme}
        seedColor={theme.seed}
        matchContents={{ vertical: true }}
        style={{ alignSelf: "stretch" }}
      >
        <SnackbarHost ref={host}>
          <ComposeSnackbar
            containerColor={theme.tokens.primary}
            contentColor={theme.tokens.primaryForeground}
            actionContentColor={theme.tokens.primaryForeground}
            dismissActionContentColor={theme.tokens.primaryForeground}
          />
        </SnackbarHost>
      </Host>
    );
  if (message === null) return null;
  return (
    <View
      accessibilityLiveRegion="polite"
      style={{
        alignSelf: "center",
        paddingHorizontal: theme.space.lg,
        paddingVertical: theme.space.md,
        borderRadius: theme.radius.capsule,
        backgroundColor: theme.tokens.floating,
      }}
    >
      <Text role="callout">{message}</Text>
    </View>
  );
}
