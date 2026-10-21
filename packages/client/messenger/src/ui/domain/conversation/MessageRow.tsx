import type { ReactNode } from "react";
import { View } from "react-native";
import { HIDDEN } from "../../components/a11y";
import { CONVERSATION } from "../../theme/conversation";

const { row } = CONVERSATION;

export type MessageRowProps = {
  /** The user's own message sits on the right. */
  mine: boolean;
  /** The sender's avatar beside the bubble: drawn, its place kept empty inside a run, or no column (outside a group). */
  avatar: "shown" | "kept" | "none";
  /** The room above the row: inside a run, or between runs. */
  gap: "run" | "between";
  /** The avatar itself, when it is drawn. */
  photo: ReactNode;
  /** The bubble, or the inline group that holds it and its suggestions. */
  bubble: ReactNode;
  /** The bubble is an inline group (C137): the avatar sits at the group's top, beside the message. */
  grouped: boolean;
};

/**
 * One message in the timeline (ui.md 3.2). The user's bubbles sit on the
 * right; incoming ones on the left, in a group after the avatar column, with
 * the avatar at the bottom of the run's last bubble (at the top of an inline
 * group, beside its message). The room above the row is small inside a run
 * and larger between runs.
 */
export function MessageRow(props: r<MessageRowProps>) {
  return (
    <View
      style={{ paddingTop: props.gap === "run" ? row.runGap : row.betweenRuns }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: props.grouped ? "flex-start" : "flex-end",
          justifyContent: props.mine ? "flex-end" : "flex-start",
          gap: row.avatarGap,
        }}
      >
        {props.avatar !== "none" && (
          <View
            {...(props.avatar === "kept" ? HIDDEN : {})}
            style={{ width: row.avatar, height: row.avatar }}
          >
            {props.avatar === "shown" && props.photo}
          </View>
        )}
        {props.bubble}
      </View>
    </View>
  );
}
