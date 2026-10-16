import type { LocalConnection } from "@common/contracts/connector";
import type { Profile } from "@common/contracts/native/read-model";
import type { SourceNetwork } from "@common/contracts/source";
import { labelMain, senderLabel } from "../conversation/senders";
import type { ChatListRow } from "./merge";

/** The profiles of the people who sent the chats' newest messages. */
export type LastSenders = {
  /** The networks whose profiles were read for the chats now listed. */
  readonly read: ReadonlySet<SourceNetwork>;
  /** By `senderKey`. */
  readonly profiles: ReadonlyMap<string, r<Profile>>;
};

/** A sender id is only meaningful within its network. */
function senderKey(network: SourceNetwork, senderId: string): string {
  return `${network}:${senderId}`;
}

/** Who sent a chat's newest message, when it was not the user. */
function incomingSender(row: r<ChatListRow>): string | null {
  const event = row.summary.lastEvent;
  return event === null || event.senderId === row.summary.accountId
    ? null
    : event.senderId;
}

/** The newest senders to look up on one connection, sorted and without repeats. */
export type SenderReads = {
  readonly connection: r<LocalConnection>;
  readonly refs: readonly string[];
};

/** One read per connection for the newest senders of the listed chats. */
export function lastSenderReads(
  rows: readonly r<ChatListRow>[],
): readonly SenderReads[] {
  const byNetwork = new Map<
    SourceNetwork,
    { connection: r<LocalConnection>; refs: Set<string> }
  >();
  for (const row of rows) {
    const sender = incomingSender(row);
    if (sender === null) continue;
    const { network } = row.summary;
    const entry = byNetwork.get(network) ?? {
      connection: row.account.connection,
      refs: new Set<string>(),
    };
    entry.refs.add(sender);
    byNetwork.set(network, entry);
  }
  return [...byNetwork.values()].map(
    (
      entry: r<{ connection: r<LocalConnection>; refs: ReadonlySet<string> }>,
    ) => ({
      connection: entry.connection,
      refs: [...entry.refs].sort(),
    }),
  );
}

/** What a profile read answered: the profiles, and whether they are for these senders. */
export type SenderRead = {
  readonly data: readonly r<Profile>[] | undefined;
  /** The profiles are from an earlier set of senders, kept while this one is read. */
  readonly isPlaceholderData: boolean;
};

/** Combines each connection's read into the lookup the rows use. */
export function lastSenders(
  reads: readonly r<SenderReads>[],
  results: readonly r<SenderRead>[],
): LastSenders {
  const read = new Set<SourceNetwork>();
  const profiles = new Map<string, r<Profile>>();
  reads.forEach((one: r<SenderReads>, index: number) => {
    const result = results[index];
    if (result?.data === undefined) return;
    const { network } = one.connection;
    if (!result.isPlaceholderData) read.add(network);
    for (const profile of result.data)
      profiles.set(senderKey(network, profile.userId), profile);
  });
  return { read, profiles };
}

/**
 * The sender's name that leads a group chat's preview ("Wei Jie"). The chat
 * list does not say which chats are groups; a direct chat is titled by the
 * other person's label (C122), so a chat is a group when its newest message
 * was sent by someone the chat is not titled by. Null for a direct chat, for
 * the user's own message and until the sender's profile is read.
 */
export function previewSender(
  row: r<ChatListRow>,
  senders: r<LastSenders> | null,
): string | null {
  const sender = incomingSender(row);
  if (sender === null || senders === null) return null;
  const { network } = row.summary;
  const profile = senders.profiles.get(senderKey(network, sender));
  // A sender not found is a real answer only once the whole set was read.
  if (profile === undefined && !senders.read.has(network)) return null;
  const label = senderLabel(sender, profile);
  const title = row.summary.title ?? row.summary.conversationId;
  return label.text === title ? null : labelMain(label);
}
