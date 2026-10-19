import {
  Host,
  Snackbar as ComposeSnackbar,
  SnackbarHost,
  type SnackbarHostRef,
} from "@expo/ui/jetpack-compose";
import { useEffect, useRef } from "react";
import { AccessibilityInfo, View } from "react-native";
import { GlassSurface } from "../../../ui/components/GlassSurface";
import { Icon } from "../../../ui/components/Icon";
import { RowAction } from "../../../ui/components/RowAction";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";
import { rememberText, type RememberRow } from "../remember-row";

export type RememberRowViewProps = {
  row: RememberRow;
  /** The Space the chat is in; null for a chat in none, which saves to the user's own memories. */
  space: string | null;
  /** Asks for the memory again, from a failed notice's "Try again". */
  onRemember: () => void;
  onUndo: (memoryId: string) => void;
  /** The room between the notice and the bottom of the window, which keeps it above the composer. */
  bottom: number;
};

/** The button a notice offers, and what it does; none while the request is in flight. */
function actionOf(
  props: r<RememberRowViewProps>,
): { label: string; run: () => void } | null {
  const { row } = props;
  if (row.kind === "saved" && !row.undoFailed)
    return { label: "Undo", run: () => props.onUndo(row.memoryId) };
  if (row.kind === "saved")
    return { label: "Try again", run: () => props.onUndo(row.memoryId) };
  if (row.kind === "failed")
    return { label: "Try again", run: props.onRemember };
  return null;
}

/** Whether Android's snackbar tells this state: it shows an outcome, never the wait. */
function outcome(row: r<RememberRow>): boolean {
  return (
    row.kind === "saved" || row.kind === "failed" || row.kind === "nothing"
  );
}

/** iOS: a short notice above the composer, a glass capsule with a mark, the words, and Undo once a memory exists. */
function IosNotice(props: r<RememberRowViewProps>) {
  const theme = useTheme();
  const { row } = props;
  const action = actionOf(props);
  const message = rememberText(row, props.space);
  const bad = row.kind === "failed" || (row.kind === "saved" && row.undoFailed);
  // VoiceOver does not read a live region, so the notice is announced when it appears and when its words change.
  useEffect(() => {
    AccessibilityInfo.announceForAccessibility(message);
  }, [message]);
  return (
    <View
      pointerEvents="box-none"
      style={{
        position: "absolute",
        left: theme.space.lg,
        right: theme.space.lg,
        bottom: props.bottom,
        alignItems: "center",
      }}
    >
      <GlassSurface radius={theme.radius.capsule}>
        <View
          accessibilityRole="text"
          accessibilityLiveRegion="polite"
          style={{
            minHeight: theme.size.hit,
            flexDirection: "row",
            alignItems: "center",
            gap: theme.space.sm,
            paddingLeft: theme.space.lg,
            paddingRight: action === null ? theme.space.lg : theme.space.xs,
          }}
        >
          <Icon
            name={row.kind === "saved" ? "check" : "clock"}
            size={18}
            color={bad ? "failure" : "primary"}
          />
          <View style={{ flexShrink: 1 }}>
            <Text
              role="callout"
              color={bad ? "failure" : "foreground"}
              numberOfLines={2}
            >
              {message}
            </Text>
          </View>
          {action !== null && (
            <RowAction
              label={action.label}
              accessibilityLabel={
                action.label === "Undo" ? "Undo remember this" : action.label
              }
              onPress={action.run}
            />
          )}
        </View>
      </GlassSurface>
    </View>
  );
}

/** Android: a Material 3 snackbar in the kit's colours, shown once there is an outcome, with Undo or Try again as its action. */
function AndroidNotice(props: r<RememberRowViewProps>) {
  const theme = useTheme();
  const host = useRef<SnackbarHostRef>(null);
  const { row } = props;
  const message = rememberText(row, props.space);
  const action = actionOf(props);
  useEffect(() => {
    if (!outcome(row)) return;
    void host.current
      ?.showSnackbar({
        message,
        ...(action === null ? {} : { actionLabel: action.label }),
        duration: "long",
      })
      .then((result) => {
        if (result === "actionPerformed") action?.run();
      });
  }, [row.kind, message]);
  return (
    <Host
      colorScheme={theme.scheme}
      seedColor={theme.seed}
      matchContents={{ vertical: true }}
      pointerEvents="box-none"
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: props.bottom,
      }}
    >
      {/* M3's snackbar on the inverse surface, which is the neutral accent here, as the kit's Snackbar draws it. */}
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
}

/**
 * What Remember this tells after the menu has closed (ui.md 3.3): "Saved to
 * Family memories" (or "Saved to your memories") with Undo, which takes the
 * memory back. On iOS it is a short notice above the composer, which shows
 * the wait too; on Android a snackbar, shown once there is an outcome. A
 * request that gave no memory says so, and a failure can be asked again.
 */
export function RememberRowView(props: r<RememberRowViewProps>) {
  const theme = useTheme();
  if (props.row.kind === "idle") return null;
  return theme.platform === "ios" ? (
    <IosNotice {...props} />
  ) : (
    <AndroidNotice {...props} />
  );
}
