import type { ReactNode } from "react";
import { View } from "react-native";
import { HIDDEN } from "../../../ui/components/a11y";
import { SPACE } from "../../../ui/theme/scale";
import type { MessageRow as Row } from "../bubbles";

/** The avatar column of an incoming message in a group: the 36 pt avatar and its gap. */
export const AVATAR_SIZE = 36;
const AVATAR_GAP = SPACE.sm;
/** Where incoming bubbles start in a group, from the row's left edge. */
const AVATAR_COLUMN = AVATAR_SIZE + AVATAR_GAP;

/** Where a message's incoming bubble starts: after the avatar column in a group, at the edge otherwise. */
export function bubbleIndent(row: r<Row>): number {
  return row.avatar === "none" ? 0 : AVATAR_COLUMN;
}

export type MessageRowProps = {
  row: Row;
  /** The sender's avatar, drawn beside the last bubble of their run. */
  avatar: ReactNode;
  /** The bubble, or the inline group that holds it and its suggestions. */
  bubble: ReactNode;
  /**
   * The bubble is an inline group (C137): the avatar sits at the group's top,
   * beside the message, rather than at the bottom beside the last suggestion.
   */
  grouped: boolean;
};

/**
 * One message in the timeline. The user's bubbles sit on the right; incoming
 * ones on the left, in a group after the avatar column, with the avatar at the
 * bottom of the run's last bubble (at the top of an inline group, beside its
 * message). The room above the row is 2 inside a run and 8 between runs.
 */
export function MessageRow(props: r<MessageRowProps>) {
  const { row } = props;
  return (
    <View style={{ paddingTop: row.gap }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: props.grouped ? "flex-start" : "flex-end",
          justifyContent: row.mine ? "flex-end" : "flex-start",
          gap: AVATAR_GAP,
        }}
      >
        {row.avatar !== "none" && (
          <View
            {...(row.avatar === "kept" ? HIDDEN : {})}
            style={{ width: AVATAR_SIZE, height: AVATAR_SIZE }}
          >
            {row.avatar === "shown" && props.avatar}
          </View>
        )}
        {props.bubble}
      </View>
    </View>
  );
}
