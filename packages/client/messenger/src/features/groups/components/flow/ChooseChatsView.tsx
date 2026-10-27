import { FlowPage, type SelectableListProps } from "../../../../ui";
import { reading } from "../../../../lib/copy";
import { INDEX_LETTERS, type ChooserChat } from "../../chooser";
import { stepOf } from "../../steps";

/** How far the read of every chat on this phone has come. */
type ChatsRead = "done" | "reading" | "failed";

export type ChooseChatsViewProps = {
  /** The chats that match the search, in the list's order under their letters. */
  chats: readonly ChooserChat[];
  /** The keys picked, in the order they were picked (every loaded chat with Select All). */
  picked: readonly string[];
  /** The picked chats themselves, for the strip while a search narrows the list. */
  pickedChats: readonly ChooserChat[];
  /** A press on a chat: the picks it leaves. */
  onPick: (picked: readonly string[]) => void;
  /** Select All is on: every chat, including chats linked later. */
  all: boolean;
  onAll: () => void;
  query: string;
  onSearch: (query: string) => void;
  read: ChatsRead;
  onRetry: () => void;
  /** At least one chat is chosen, or Select All is on. */
  canContinue: boolean;
  onContinue: () => void;
};

/** What picking means (C136's privacy wording), under the picks (R3-43). */
const PICK_HELP =
  "Your Space makes its memories from the chats you pick here. Members see those memories, never the messages.";

/** What the list says: reading, a failed read with Try again, or why it is empty. */
function statusOf(
  props: r<ChooseChatsViewProps>,
): SelectableListProps["status"] {
  const none = props.chats.length === 0;
  if (props.read === "failed")
    return {
      state: "failed",
      label: "Could not read all chats.",
      onRetry: props.onRetry,
    };
  if (props.read === "reading")
    return {
      state: "loading",
      label: reading(none ? "your chats" : "more chats"),
    };
  if (!none) return undefined;
  return {
    state: "empty",
    label:
      props.query.trim() === ""
        ? "No chats on this phone yet."
        : "No chats match your search.",
  };
}

/**
 * Step 1, "Choose Chats", as a picker (ui.md 3.9, §0 R-6): the title and
 * "Step 1 of 4" pinned under the bar; the picks as a strip that never
 * scrolls (R3-42), or while there are none a callout (R3-41) that says what
 * picking means, which is the help (R3-43) under the picks once there are
 * some: the page's one explanation (AD0-85); the kit's search (R3-44);
 * Select All, which includes chats linked later; the chats under their
 * letters with the A–Z index; and Continue, which waits for one chat.
 */
export function ChooseChatsView(props: r<ChooseChatsViewProps>) {
  const status = statusOf(props);
  const nonePicked = props.picked.length === 0 && !props.all;
  return (
    <FlowPage
      title="Choose Chats"
      step={stepOf("chats")}
      picker={{
        items: props.chats,
        selected: props.picked,
        picked: props.pickedChats,
        onChange: props.onPick,
        // One explanation (AD0-85): while nothing is picked it is the callout in the strip's place (R3-41), and
        // once something is picked, the help under the strip (R3-43). No "pick at least one" before the person
        // has tried to go on: the disabled Continue says it.
        ...(nonePicked ? {} : { help: PICK_HELP }),
        search: {
          value: props.query,
          onChange: props.onSearch,
          placeholder: "Search chats",
        },
        selectAll: {
          label: "Select all chats",
          caption: "Includes chats you link later",
          selected: props.all,
          onChange: props.onAll,
        },
        index: INDEX_LETTERS,
        ...(nonePicked ? { callout: { tone: "info", body: PICK_HELP } } : {}),
        ...(status === undefined ? {} : { status }),
      }}
      action={{
        primary: {
          label: "Continue",
          onPress: props.onContinue,
          disabled: !props.canContinue,
        },
      }}
    />
  );
}
