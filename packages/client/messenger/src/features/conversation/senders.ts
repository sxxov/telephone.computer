import type {
  Profile,
  ReadTimelineResponse,
} from "@common/contracts/native/read-model";

/** The loaded pages' senders, sorted and without repeats. */
export function senderRefs(
  pages: readonly r<ReadTimelineResponse>[],
): readonly string[] {
  const senders = new Set<string>();
  for (const page of pages)
    for (const event of page.events) senders.add(event.senderId);
  return [...senders].sort();
}

/** Profiles by sender id. */
export function profilesBySender(
  profiles: readonly r<Profile>[],
): ReadonlyMap<string, r<Profile>> {
  return new Map(
    profiles.map((profile: r<Profile>) => [profile.userId, profile] as const),
  );
}

// A source id longer than this shows its first and last characters only.
const SHORT_ID_LENGTH = 12;
const SHORT_ID_END = 4;

function shortId(senderId: string): string {
  return senderId.length <= SHORT_ID_LENGTH
    ? senderId
    : `${senderId.slice(0, SHORT_ID_END)}…${senderId.slice(-SHORT_ID_END)}`;
}

/**
 * Who sent a message, as the timeline names them: the name the source gave,
 * else their phone number, else a short form of their source id.
 */
export function senderLabel(
  senderId: string,
  profile: r<Profile> | undefined,
): string {
  const name = profile?.displayName?.trim() ?? "";
  return name === "" ? (profile?.phone ?? shortId(senderId)) : name;
}
