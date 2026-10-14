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
 * How the app names a person (C122): `text` in full, and `note`, its
 * secondary part shown lighter, or null.
 */
export type PersonLabel = { text: string; note: string | null };

function trimmed(value: string | null | undefined): string {
  return value?.trim() ?? "";
}

/**
 * Who sent a message, named the way WhatsApp names people (C122): the name
 * the user saved; else a business's name; else their number with "~" and the
 * name they set beside it; else that "~" name alone when the number is
 * hidden; else a short form of their source id. The connector runtime
 * applies the same rule to direct chat titles.
 */
export function senderLabel(
  senderId: string,
  profile: r<Profile> | undefined,
): PersonLabel {
  const name = trimmed(profile?.name) || trimmed(profile?.businessName);
  const push = trimmed(profile?.pushName);
  const phone = trimmed(profile?.phone);
  if (name !== "") return { text: name, note: null };
  if (phone !== "" && push !== "")
    return { text: `${phone} ~${push}`, note: `~${push}` };
  if (phone !== "") return { text: phone, note: null };
  if (push !== "") return { text: `~${push}`, note: null };
  return { text: shortId(senderId), note: null };
}

/** The label's main part: the whole text less its note. */
export function labelMain(label: r<PersonLabel>): string {
  return label.note === null
    ? label.text
    : label.text.slice(0, label.text.length - label.note.length).trimEnd();
}
