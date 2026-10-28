import type {
  Profile,
  ReadTimelineResponse,
  TimelineEvent,
} from "@common/contracts/native/read-model";

/**
 * The loaded pages' senders and the senders of the quoted messages read by reference (V20), sorted and without repeats: one
 * profile read names everyone a conversation draws, so a quote's sender is a name when the quote is.
 */
export function senderRefs(
  pages: readonly r<ReadTimelineResponse>[],
  quoted: readonly r<TimelineEvent>[] = [],
): readonly string[] {
  const senders = new Set<string>();
  for (const page of pages)
    for (const event of page.events) senders.add(event.senderId);
  for (const event of quoted) senders.add(event.senderId);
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
