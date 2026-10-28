import type { Membership } from "../groups/view";

/** What Chats waits on, so it draws placeholders for it and never an empty list or pills that grow (OWN-6, T13). */
export type ChatsWaiting = {
  /** The connections are opening. */
  connecting: boolean;
  /** The list's content is not decided yet: the connections opening, or a Space's chats being checked. */
  settling: boolean;
  /** The pills' Spaces or counts are still being read (and the wait has not run out). */
  pills: boolean;
};

/** What decides the waits. */
type WaitingInput = {
  connecting: boolean;
  /** The first read of the chats as a wait with a budget: null once nothing is pending. */
  reading: "reading" | "overdue" | null;
  groupsSettled: boolean;
  countsSettled: boolean;
  membership: r<Membership>;
  /** The pills have waited as long as they will. */
  patient: boolean;
};

/**
 * The list waits while the connections open or a Space's chats are checked (an empty answer is only real once
 * they are); the pills wait for those, the first read, the Spaces list and every Space's count, until they have
 * waited as long as they will.
 */
export function waitingOf(input: r<WaitingInput>): ChatsWaiting {
  const { membership } = input;
  const checkingSpace =
    membership.kind === "pending" ||
    (membership.kind === "listed" && !membership.complete);
  const deciding =
    input.connecting ||
    input.reading !== null ||
    !input.groupsSettled ||
    !input.countsSettled;
  return {
    connecting: input.connecting,
    settling: input.connecting || checkingSpace,
    pills: deciding && !input.patient,
  };
}
