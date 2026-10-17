import type { ActiveLink } from "./requests";

/** One active invite link as the Space screen lists it. */
export type LinkRow = {
  linkId: string;
  /** "3 of 50 joined · Expires Oct 24". */
  subtitle: string;
  /** What a screen reader says for its Revoke button. */
  revokeLabel: string;
};

/** The day a link lapses, in the phone's time zone unless one is given ("Oct 24"). */
function expiryDay(expiresAt: number, timeZone?: string): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    ...(timeZone === undefined ? {} : { timeZone }),
  }).format(new Date(expiresAt));
}

/** The Space screen's rows for the links the server lists, in its order (newest first). */
export function linkRows(
  links: readonly r<ActiveLink>[],
  timeZone?: string,
): readonly LinkRow[] {
  return links.map((link: r<ActiveLink>) => {
    const joined = `${String(link.uses)} of ${String(link.maxUses)} joined`;
    return {
      linkId: link.linkId,
      subtitle: `${joined} · Expires ${expiryDay(link.expiresAt, timeZone)}`,
      revokeLabel: `Revoke the invite link, ${joined}`,
    };
  });
}

/** The answer to making or revoking a link, in words; "" when it worked. */
export function linkAnswerText(
  kind:
    | "created"
    | "revoked"
    | "existing"
    | "not_authorized"
    | "seat_limit"
    | undefined,
): string {
  if (kind === "seat_limit")
    return "This Space has used all the seats on its plan, so a link could admit nobody. Upgrade the plan or remove a member.";
  return kind === "not_authorized"
    ? "You cannot manage invite links in this Space."
    : "";
}
