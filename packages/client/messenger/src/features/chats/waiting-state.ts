import type { Membership } from "../groups/view";

/** What Chats waits on, so it draws placeholders for it and never an empty list or pills that grow (OWN-6, T13). */
export type ChatsWaiting = {
  /** The connections are opening. */
  connecting: boolean;
  /** The list's content is not decided yet: the connections opening, or a Space's chats being checked. */
  settling: boolean;
};

/** What decides the waits. */
type WaitingInput = {
  connecting: boolean;
  membership: r<Membership>;
};

/**
 * The list waits while the connections open or a Space's chats are checked (an empty answer is only real once
 * they are). The pills wait for nothing (C146): each draws as it is known, and a count or a Space still being read is
 * a slot of its own.
 */
export function waitingOf(input: r<WaitingInput>): ChatsWaiting {
  const { membership } = input;
  const checkingSpace =
    membership.kind === "pending" ||
    (membership.kind === "listed" && !membership.complete);
  return {
    connecting: input.connecting,
    settling: input.connecting || checkingSpace,
  };
}
