import type { ReadMembersResponse } from "@common/contracts/native/members";
import type { Profile } from "@common/contracts/native/read-model";
import { senderLabel } from "../../lib/names";

/** One person of a group as the settings list shows them. */
export type MemberRow = {
  readonly userId: string;
  readonly name: string;
  readonly role: "Admin" | "Member";
  readonly self: boolean;
  /** The member's photo, as the phone's media handle: the chat list's own photo lookup reads it; null when none is held. */
  readonly avatar: string | null;
};

/** The ids whose names a set of pages needs, sorted and without repeats; the linked account has none to read. */
export function memberRefs(
  pages: readonly r<ReadMembersResponse>[],
): readonly string[] {
  const refs = new Set<string>();
  for (const page of pages)
    for (const member of page.members)
      if (!member.self) refs.add(member.userId);
  return [...refs].sort();
}

/**
 * The loaded members as rows, in the order the runtime listed them (admins
 * first): each named the way the app names people (C122), the linked account
 * "You".
 */
export function memberRows(
  pages: readonly r<ReadMembersResponse>[],
  profiles: ReadonlyMap<string, r<Profile>>,
): readonly MemberRow[] {
  return pages.flatMap((page: r<ReadMembersResponse>) =>
    page.members.map((member): MemberRow => ({
      userId: member.userId,
      name: member.self
        ? "You"
        : senderLabel(member.userId, profiles.get(member.userId)).text,
      role: member.admin ? "Admin" : "Member",
      self: member.self,
      avatar: profiles.get(member.userId)?.avatar ?? null,
    })),
  );
}

/** The total the first page reports; null before any read. */
export function memberTotal(
  pages: readonly r<ReadMembersResponse>[] | undefined,
): number | null {
  return pages?.[0]?.total ?? null;
}
