import type { Profile } from "@common/contracts/native/read-model";

/** A chat as far as its name goes: what the source calls it, and its id for when it calls it nothing. */
type Titled = {
  readonly title: string | null;
  readonly conversationId: string;
};

/** What a chat is called: its title, or its id when the chat has none. */
export function chatTitle(chat: r<Titled>): string {
  return chat.title ?? chat.conversationId;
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
type PersonLabel = { text: string; note: string | null };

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

/**
 * A person's name in the two roles the app sets it in everywhere (AD5-7): `main`, the number or the contact's name,
 * in the title role, and `note`, the "~push name" beside it, in the secondary role, or undefined. A caller passes both
 * to the kit's row (`title`, `titleNote`) and never the label's whole text as one run.
 */
export type NameParts = { main: string; note?: string };

/** A person's label in its two roles. */
export function nameParts(label: r<PersonLabel>): NameParts {
  return label.note === null
    ? { main: label.text }
    : { main: labelMain(label), note: label.note };
}

/** A chat's name in its two roles: a direct chat's title carries its note (`titleNote`) as its own part. */
export function chatNameParts(
  chat: r<Titled & { readonly titleNote?: string | null }>,
): NameParts {
  const title = chatTitle(chat);
  return chat.title === null || (chat.titleNote ?? null) === null
    ? { main: title }
    : nameParts({ text: title, note: chat.titleNote ?? null });
}

/** Up to two initials of a name, for a chat or person with no photo. */
export function initials(name: string): string {
  const firsts = name
    .split(/\s+/u)
    .map((word: string) => /\p{L}/u.exec(word)?.[0] ?? "")
    .filter((letter: string) => letter !== "");
  const picked =
    firsts.length > 1 ? `${firsts[0] ?? ""}${firsts.at(-1) ?? ""}` : firsts[0];
  return (picked ?? name.trim().slice(0, 1)).toUpperCase();
}

/** What a strip of picks calls a person or chat: its first word, as short as a badge allows. */
export function shortName(name: string): string {
  const trimmedName = name.trim();
  return trimmedName.split(/\s+/u)[0] ?? trimmedName;
}

/**
 * Whether what was typed finds something: every field is searched as one text,
 * in any case and ignoring the space around the query; an empty query finds
 * everything. A list that reads page by page filters what has loaded.
 */
export function matchesQuery(
  query: string,
  ...fields: readonly string[]
): boolean {
  const wanted = query.trim().toLowerCase();
  return wanted === "" || fields.join(" ").toLowerCase().includes(wanted);
}
