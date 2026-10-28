/** The shape the kept entries are written in: a change to any kept answer's type bumps it, and the old entries go. */
export const LAST_KNOWN_FORMAT = "1";

/**
 * The server reads the phone keeps a copy of (C146, X1): content-free answers the screens draw at once on a cold start
 * and then revalidate. Never a message, a memory's text or a name of anyone but the signed-in person: the account's
 * name, email and sign-in providers, the Spaces with their plans and roles, the subscriptions that fund them, each Space's chat selection and
 * usage figures, and how many memories a chat has. An allowlist by query key, so a read added later is not kept by accident.
 */
export function keptQuery(key: readonly unknown[]): boolean {
  const [scope, , kind] = key;
  if (scope === "account") return key[1] === "me";
  if (scope === "groups")
    return (
      kind === "list" ||
      kind === "selection" ||
      kind === "space-chats" ||
      // A Space's usage: its seats, its messages this month, its plan's state; figures only.
      kind === "usage" ||
      // The account's subscriptions, which the Space's plan row names its plan and renewal from (plan, state, dates).
      kind === "subscriptions"
    );
  return scope === "memories" && kind === "count";
}

/** The account's own key: the signed-in person's answer, which decides whose entries these are. */
export function isAccountKey(key: readonly unknown[]): boolean {
  return key[0] === "account" && key[1] === "me";
}

const SET_TAG = "$set";

/** JSON with `Set`s kept as a tagged array (a Space's selection holds its chat keys in one). */
export function toJson(data: unknown): string {
  return JSON.stringify(data, (_key: string, value: unknown) =>
    value instanceof Set ? { [SET_TAG]: [...value] } : value,
  );
}

/** What `toJson` wrote, `Set`s restored. */
export function fromJson(text: string): unknown {
  return JSON.parse(text, (_key: string, value: unknown) => {
    if (
      typeof value === "object" &&
      value !== null &&
      SET_TAG in value &&
      Array.isArray((value as Record<string, unknown>)[SET_TAG])
    )
      return new Set((value as Record<string, unknown[]>)[SET_TAG]);
    return value;
  });
}
