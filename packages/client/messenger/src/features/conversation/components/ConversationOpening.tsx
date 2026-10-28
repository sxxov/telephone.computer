import {
  Composer,
  ComposerDock,
  FloatingLayer,
  MessageListSkeleton,
} from "../../../ui";
import { useFloatingLayout } from "../floating";

/** A press that does nothing: the composer of a chat still opening is drawn whole, and answers nothing yet. */
const NOTHING = () => undefined;

/** The composer as it will be for a chat that takes messages, until the chat is known (OWN-6): the enabled field, Attach in its place and Send idle. */
const OPENING = {
  text: "",
  onChange: NOTHING,
  placeholder: "Message",
  pending: true,
  canSend: false,
  onSend: NOTHING,
  sendLabel: "Send",
  attach: { label: "Attach", items: [], onSelect: NOTHING },
} as const;

/**
 * A chat as it opens (OWN-6, the push rule): its first frame is the conversation's own, the placeholder messages
 * where the timeline will be (under one shimmer, newest above the composer) and the composer at its final height,
 * the enabled "Message" field, never a line of words about loading and never a state the screen will not end in.
 * The conversation takes its place once the push has ended and the chat's rows have been read; the header is
 * the chat's own from the first frame (the screen sets it from the chat's list row).
 */
export function ConversationOpening(props: r<{ group: boolean | null }>) {
  const layout = useFloatingLayout();
  return (
    <>
      <MessageListSkeleton bottom={layout.bottom} group={props.group} />
      <FloatingLayer keyboardOffset={layout.keyboardOffset}>
        <ComposerDock
          bottom={layout.dock}
          onHeight={layout.setComposerHeight}
          dimmed={false}
        >
          <Composer {...OPENING} />
        </ComposerDock>
      </FloatingLayer>
    </>
  );
}
