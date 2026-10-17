import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { Icon } from "../../../ui/components/Icon";
import { hitSlopFor } from "../../../ui/components/hit";
import { pressFeedback } from "../../../ui/components/press";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";
import type { IconName } from "../../../ui/icons";
import type { PhotoFrame } from "../../media/components/MessageMedia";
import { Bubble } from "./Bubble";
import { MARK_TEXT, type SendMark, type SendRow } from "../sends";

export type SendRowsProps = {
  /** Oldest first, below the timeline's newest message. */
  rows: readonly SendRow[];
  hasOlder: boolean;
  onLoadOlder: () => void;
  /** Sends the draft again. */
  onRetry: () => void;
};

/** What a send carries, named inside its bubble. */
function Attachment(props: r<{ label: string }>) {
  const icon: IconName = props.label.startsWith("Photo")
    ? "photo"
    : props.label.startsWith("Location")
      ? "location"
      : "document";
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <Icon name={icon} size={18} color="bubbleOutForeground" />
      <Text role="callout" color="bubbleOutForeground">
        {props.label}
      </Text>
    </View>
  );
}

/** The line under a bubble that did not go as planned. */
function Outcome(props: r<{ row: SendRow; onRetry: () => void }>) {
  const theme = useTheme();
  const { row } = props;
  const failure = row.mark === "not_sent" || row.mark === "failed";
  if (!failure && row.mark !== "unconfirmed") return null;
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "flex-end",
        gap: 2,
        minHeight: 24,
      }}
    >
      <Text
        role="caption"
        strong
        color={failure ? "failure" : "mutedForeground"}
      >
        {row.mark === "not_sent" && row.retry
          ? "Not sent ·"
          : MARK_TEXT[row.mark]}
      </Text>
      {row.retry && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Retry sending: ${row.bubble.text ?? row.attachment ?? "message"}`}
          hitSlop={hitSlopFor(theme, { height: 24, width: 44 })}
          onPress={props.onRetry}
          {...pressFeedback(theme, { justifyContent: "center" })}
        >
          <Text role="caption" strong color="failure">
            Retry
          </Text>
        </Pressable>
      )}
    </View>
  );
}

function failed(mark: SendMark): boolean {
  return mark === "not_sent" || mark === "failed";
}

/** One send the chat does not show yet: the user's bubble, the alert beside it if it failed, and the outcome under it. */
function Row(props: r<{ row: SendRow; onRetry: () => void }>) {
  const { row } = props;
  const media: ((frame: r<PhotoFrame>) => ReactNode) | null =
    row.attachment === null
      ? null
      : () => <Attachment label={row.attachment ?? ""} />;
  return (
    <View style={{ paddingTop: row.gap }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "flex-end",
          gap: 8,
        }}
      >
        {failed(row.mark) && <Icon name="warning" size={20} color="failure" />}
        <Bubble view={row.bubble} media={media} sparkle={null} />
      </View>
      <Outcome row={row} onRetry={props.onRetry} />
    </View>
  );
}

/**
 * Sends the source has not echoed into the chat yet, as the user's bubbles
 * with how each stands (U05): sending, sent, not sent with Retry, or
 * couldn't send.
 */
export function SendRows(props: r<SendRowsProps>) {
  const theme = useTheme();
  if (props.rows.length === 0 && !props.hasOlder) return null;
  return (
    <View>
      {props.hasOlder && (
        <View style={{ marginTop: theme.space.sm }}>
          <Pressable
            accessibilityRole="button"
            onPress={props.onLoadOlder}
            {...pressFeedback(theme, {
              minHeight: theme.size.hit,
              alignItems: "center",
              justifyContent: "center",
            })}
          >
            <Text role="callout" strong color="primary">
              Older sent messages
            </Text>
          </Pressable>
        </View>
      )}
      {props.rows.map((row: r<SendRow>) => (
        <Row key={row.key} row={row} onRetry={props.onRetry} />
      ))}
    </View>
  );
}
