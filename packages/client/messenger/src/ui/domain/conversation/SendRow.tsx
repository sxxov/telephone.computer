import type { ReactNode } from "react";
import { View } from "react-native";
import { Button } from "../../controls/Button";
import type { IconName } from "../../icons";
import { Icon } from "../../primitives/Icon";
import { Text } from "../../primitives/Text";
import { CONVERSATION } from "../../theme/conversation";
import { useTheme } from "../../theme/useTheme";

/** What a send carries, named inside the user's bubble: its glyph and its words. */
export function SendAttachment(props: r<{ icon: IconName; label: string }>) {
  const theme = useTheme();
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: theme.spacing[2],
      }}
    >
      <Icon name={props.icon} size="inline" tone="onAccent" />
      <Text textStyle="supporting" tone="onAccent">
        {props.label}
      </Text>
    </View>
  );
}

/** The line under a send that did not go as planned: the words, and a retry where it can be tried again. */
export type SendOutcome = {
  text: string;
  /** A failure is said in the failure colour; an unconfirmed send quietly. */
  failure: boolean;
  retry?: { label: string; accessibilityLabel: string; onPress: () => void };
};

export type SendRowProps = {
  /** The user's bubble. */
  bubble: ReactNode;
  /** The send failed: the warning glyph beside the bubble. */
  failed: boolean;
  /** How it stands, under the bubble; null when it went as planned. */
  outcome: SendOutcome | null;
  /** The room above it: close under the send before it, or a run's gap. */
  gap: "run" | "between";
};

/** The outcome line, at the bubble's end. */
function Outcome(props: r<{ outcome: SendOutcome }>) {
  const { outcome } = props;
  const tone = outcome.failure ? "destructive" : "secondary";
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "flex-end",
      }}
    >
      <Text textStyle="caption" strong tone={tone}>
        {outcome.text}
      </Text>
      {outcome.retry !== undefined && (
        <Button
          label={outcome.retry.label}
          accessibilityLabel={outcome.retry.accessibilityLabel}
          emphasis="tertiary"
          tone="destructive"
          size="small"
          onPress={outcome.retry.onPress}
        />
      )}
    </View>
  );
}

/**
 * One send the chat does not show yet (ui.md 3.2, send states): the user's
 * bubble on the right, the warning glyph beside it when it failed, and under
 * it how it stands ("Not sent ·" with Retry, "Couldn't send", or that the
 * source did not confirm it).
 */
export function SendRow(props: r<SendRowProps>) {
  const { row } = CONVERSATION;
  return (
    <View
      style={{
        paddingTop: props.gap === "run" ? row.runGap : row.betweenRuns,
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "flex-end",
          gap: row.avatarGap,
        }}
      >
        {props.failed && (
          <Icon name="warning" size="inline" tone="destructive" />
        )}
        {props.bubble}
      </View>
      {props.outcome !== null && <Outcome outcome={props.outcome} />}
    </View>
  );
}
