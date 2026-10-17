import { View } from "react-native";
import { SecondaryButton } from "../../../ui/components/SecondaryButton";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";
import type { HistoryBanner } from "../usage-text";

export type HistoryNoticeProps = {
  banner: r<HistoryBanner>;
  /** The history call that is running; its button waits and both are off. */
  busy: "continue" | "pause" | null;
  onContinue: () => void;
  onKeepPaused: () => void;
  /** What the last call failed with, in words, or "". */
  failure: string;
};

/**
 * The history banner on a Space's Chats tab (C134), above its chats: that history paused itself to save usage,
 * with the figures, and for the owner or an admin Continue or Keep paused. It is one alert for a screen reader.
 */
export function HistoryNotice(props: r<HistoryNoticeProps>) {
  const theme = useTheme();
  const running = props.busy !== null;
  return (
    <View
      style={{
        marginHorizontal: theme.space.lg,
        marginBottom: theme.space.sm,
        padding: theme.space.lg,
        borderRadius: theme.radius.card,
        backgroundColor: theme.tokens.card,
        gap: theme.space.xs,
      }}
    >
      <View
        accessible
        accessibilityRole="alert"
        style={{ gap: theme.space.xs }}
      >
        <Text role="callout" strong>
          {props.banner.title}
        </Text>
        <Text role="caption" color="mutedForeground">
          {props.banner.body}
        </Text>
      </View>
      {props.banner.choice && (
        <View style={{ flexDirection: "row", gap: theme.space.sm }}>
          <SecondaryButton
            variant="text"
            label={props.busy === "continue" ? "Continuing…" : "Continue"}
            disabled={running}
            onPress={props.onContinue}
            layout={{ alignSelf: "flex-start" }}
          />
          <SecondaryButton
            variant="text"
            label={props.busy === "pause" ? "Pausing…" : "Keep paused"}
            disabled={running}
            onPress={props.onKeepPaused}
            layout={{ alignSelf: "flex-start" }}
          />
        </View>
      )}
      {props.failure !== "" && (
        <Text role="callout" color="failure">
          {props.failure}
        </Text>
      )}
    </View>
  );
}
