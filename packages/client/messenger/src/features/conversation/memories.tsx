import { createContext, useMemo, type ReactNode } from "react";
import { useSignedInAccount } from "../account/api";
import type { ReadyAccount } from "../groups/api";
import { useMemoriesForMessages } from "../memories/api";
import type { MessageMemories } from "../memories/actions";

/** The memories of the messages on screen, and who may open them. */
export type ChatMemories = {
  readonly byMessage: ReadonlyMap<string, MessageMemories>;
  /** The signed-in account that read them; null when there is none, and then no message has memories. */
  readonly account: ReadyAccount | null;
  readonly chatKey: string;
  /** The ids whose first read has answered, joined as the window names them; null before any has. */
  readonly readFor: string | null;
  /** The window's first read is still out: the marks are not known yet, so the first paint waits for them (OWN-6). */
  readonly pending: boolean;
};

const NO_MEMORIES: ChatMemories = {
  byMessage: new Map(),
  account: null,
  chatKey: "",
  readFor: null,
  pending: false,
};

export const MemoriesContext = createContext<ChatMemories>(NO_MEMORIES);

/**
 * Gives the timeline's rows the memories of the messages named, read in the same render that draws them: a window whose answer is in
 * the query cache (the opening read put it there, `readChatOpening`) is known at the first frame, so the first paint never waits a
 * render for an effect to publish it (C146). A row reads its own message's entry, so a message that scrolled away is not asked for again
 * (the ids are the visible window's, `memoryWindowIds`).
 */
export function MemoriesProvider(
  props: r<{
    chatKey: string;
    messageIds: readonly string[];
    children: ReactNode;
  }>,
) {
  // The signed-in account keeps one identity until the user changes.
  const account = useSignedInAccount();
  const read = useMemoriesForMessages(account, props.chatKey, props.messageIds);
  const ids = props.messageIds.join("\n");
  const answered = !read.pending && !read.stale;
  const value = useMemo(
    (): ChatMemories =>
      account === null
        ? NO_MEMORIES
        : {
            byMessage: read.byMessage,
            account,
            chatKey: props.chatKey,
            // Once the window's first read has answered, even with nothing (a failure, a message with no memory).
            readFor: answered ? ids : null,
            pending: props.messageIds.length > 0 && !answered,
          },
    [account, read.byMessage, props.chatKey, answered, ids],
  );
  return <MemoriesContext value={value}>{props.children}</MemoriesContext>;
}
