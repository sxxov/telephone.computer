import { useContext, type ReactNode } from "react";
import { View, type LayoutChangeEvent } from "react-native";
import { HIDDEN } from "../../primitives/a11y";
import { CONVERSATION } from "../../theme/conversation";
import { useTheme } from "../../theme/useTheme";
import { SwipeEdgeContext } from "./swipeEdge";
import { ReactionsMark, type ReactionCount } from "./parts/ReactionsMark";

const { row, reactions } = CONVERSATION;

export type MessageRowProps = {
  /** The `nativeID` of the reactions' capsule: the iOS long-press menu finds it by it, to lift it with the bubble and hide it with the original (AD5-9). */
  reactionsId?: string;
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
  /** What people reacted to the message with: shown at rest in a capsule under the bubble (C135). */
  reactions?: readonly ReactionCount[];
};

export type { ReactionCount };

/**
 * One message in the timeline (ui.md 3.2). The user's bubbles sit on the
 * right; incoming ones on the left, in a group after the avatar column, with
 * the avatar at the bottom of the run's last bubble (at the top of an inline
 * group, beside its message). The room above the row is small inside a run
 * and larger between runs. The reactions it carries sit under the bubble, on
 * its own side, so the row is that much taller and nothing moves when one comes.
 */
export function MessageRow(props: r<MessageRowProps>) {
  const edge = useContext(SwipeEdgeContext);
  // iOS tells where an own bubble begins, for the swipe's arrow to stand beside it (C151). The bubble's width there is a number of points,
  // so the view around it changes nothing of its size; Android's may be a share of the row and is left as it was.
  const iOwn = useTheme().platform === "ios" && props.mine;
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
        {iOwn && edge !== null ? (
          <View
            onLayout={(event: r<LayoutChangeEvent>) =>
              edge.set(event.nativeEvent.layout.x)
            }
          >
            {props.bubble}
          </View>
        ) : (
          props.bubble
        )}
      </View>
      {props.reactions !== undefined && props.reactions.length > 0 && (
        <View
          // Part of the message: the long-press menu lifts it with the bubble and hides it with it.
          collapsable={false}
          {...(props.reactionsId === undefined
            ? {}
            : { nativeID: props.reactionsId })}
          style={{
            alignSelf: props.mine ? "flex-end" : "flex-start",
            marginTop: reactions.gap,
            // Level with the bubble's words: after the avatar column in a group, and in from the edge by the bubble's padding.
            marginLeft: props.mine
              ? 0
              : reactions.inset +
                (props.avatar === "none" ? 0 : row.avatarColumn),
            marginRight: props.mine ? reactions.inset : 0,
          }}
        >
          <ReactionsMark reactions={props.reactions} />
        </View>
      )}
    </View>
  );
}
