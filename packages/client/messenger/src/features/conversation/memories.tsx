import {
  createContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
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

type ReaderProps = {
  account: ReadyAccount;
  chatKey: string;
  messageIds: readonly string[];
  onRead: (read: Omit<ChatMemories, "pending">) => void;
};

/** A signature of what was read, so an unchanged answer is not published again. */
function signature(byMessage: ReadonlyMap<string, MessageMemories>): string {
  return [...byMessage]
    .map(
      ([id, memories]: readonly [string, MessageMemories]) =>
        `${id}:${String(memories.count)}:${memories.memoryIds.join(",")}`,
    )
    .join("|");
}

/**
 * Reads the memories of the messages on screen (P3-17) and publishes them. It
 * is mounted only with a signed-in account, beside the timeline rather than
 * above it, so the timeline stays mounted when the account becomes ready.
 */
function MemoryReader(props: r<ReaderProps>) {
  const { account, chatKey, messageIds, onRead } = props;
  const read = useMemoriesForMessages(account, chatKey, messageIds);
  const sign = signature(read.byMessage);
  const ids = messageIds.join("\n");
  useEffect(() => {
    onRead({
      byMessage: read.byMessage,
      account,
      chatKey,
      // Once the window's first read has answered, even with nothing (a failure, a message with no memory).
      readFor: read.pending ? null : ids,
    });
  }, [sign, account, chatKey, read.pending, ids]);
  return null;
}

/**
 * Gives the timeline's rows the memories of the messages named. A row reads
 * its own message's entry, so a message that scrolled away is not asked for
 * again (the ids are the visible window's, `memoryWindowIds`).
 */
export function MemoriesProvider(
  props: r<{
    chatKey: string;
    messageIds: readonly string[];
    children: ReactNode;
  }>,
) {
  // The signed-in account keeps one identity until the user changes: the reader publishes when it does, and a new object each render would publish again without end.
  const account = useSignedInAccount();
  const [read, setRead] = useState<Omit<ChatMemories, "pending">>(NO_MEMORIES);
  const ids = props.messageIds.join("\n");
  const value = useMemo(
    (): ChatMemories =>
      account === null
        ? NO_MEMORIES
        : {
            ...read,
            // Derived from the window now, not from what the reader has published, so there is no render between the window arriving and the read being known to be out.
            pending: props.messageIds.length > 0 && read.readFor !== ids,
          },
    [account === null, read, ids],
  );
  return (
    <MemoriesContext value={value}>
      {account !== null && (
        <MemoryReader
          account={account}
          chatKey={props.chatKey}
          messageIds={props.messageIds}
          onRead={setRead}
        />
      )}
      {props.children}
    </MemoriesContext>
  );
}
