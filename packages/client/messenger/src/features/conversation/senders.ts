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
