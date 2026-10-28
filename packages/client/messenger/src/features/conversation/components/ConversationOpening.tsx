import type { CanonicalChatRef } from "@common/contracts/source";
import type { DraftStore } from "../../../data/drafts";
import { useDraft } from "../../composer/api";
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

/** Where the chat's draft is, so the opening composer holds it from the first frame. */
type DraftSource = {
  drafts: DraftStore;
  owner: string;
  chat: CanonicalChatRef;
};

/** The opening composer with the chat's draft in the field from the first frame: no "Message" placeholder that the draft then replaces, and Send as it will be. */
function Drafted(props: r<DraftSource>) {
  const text = useDraft(props.drafts, props.owner, props.chat).text;
  return (
    <Composer
      {...OPENING}
      text={text}
      canSend={props.drafts.canSend(props.owner, props.chat)}
    />
  );
}

/**
 * A chat as it opens (OWN-6, the push rule): its first frame is the conversation's own, the placeholder messages
 * where the timeline will be (under one shimmer, newest above the composer) and the composer at its final height,
 * the enabled "Message" field, never a line of words about loading and never a state the screen will not end in.
 * The conversation takes its place once the push has ended and the chat's rows have been read; the header is
 * the chat's own from the first frame (the screen sets it from the chat's list row).
 */
export function ConversationOpening(
  props: r<{ group: boolean | null; draft: DraftSource | null }>,
) {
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
          {props.draft === null ? (
            <Composer {...OPENING} />
          ) : (
            <Drafted {...props.draft} />
          )}
        </ComposerDock>
      </FloatingLayer>
    </>
  );
}
