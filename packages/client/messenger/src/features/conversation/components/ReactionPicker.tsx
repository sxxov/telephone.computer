import { useContext } from "react";
import { EmojiPicker } from "../../../ui";
import { MessageStateContext } from "../message-state";
import { ownReaction, reactionRequest } from "../reactions";

/** The picker's heading and its field's hint. */
const TITLE = "Choose a reaction";
const HINT = "Or type any emoji";

/**
 * Every emoji, to react to a message with (C150): the "+" at the end of the
 * reaction palette opens it for that message, and one tap on an emoji sends
 * the reaction through the same action as the six. Choosing the account's own
 * reaction again takes it back, as it does in the palette.
 */
export function ReactionPicker() {
  const state = useContext(MessageStateContext);
  const press = state.pickingFor;
  const close = () => state.pickReaction(null);
  return (
    <EmojiPicker
      open={press !== null}
      onDismiss={close}
      title={TITLE}
      fieldHint={HINT}
      onPick={(emoji: string) => {
        if (press === null) return;
        const { messageId, partId } = press.event;
        state.react({
          messageId,
          partId,
          emoji: reactionRequest(
            emoji,
            ownReaction(state.reactionsOf(messageId)),
          ),
        });
        close();
      }}
    />
  );
}
