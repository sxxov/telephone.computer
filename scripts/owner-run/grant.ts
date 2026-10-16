import type { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { parseArgs } from "node:util";

// The pilot-grant operator command (plan064 UI-10 part 2, scripts/grant-pilot.ts). Real billing is not
// available, so a person creates a Space from an operator grant (docs/requirements/identity-and-billing.md):
// a `pilot_grants` row in the control DB, checked server-side when the Space is created, which the app asks
// for with EXPO_PUBLIC_PILOT_GRANTS=1 (P3-19). A grant is not a client-side bypass and is consumed by one Space.

/** How many grants one run adds when --count is not given, and the most it may add. */
const DEFAULT_GRANTS = 1;
const MAX_GRANTS = 10;

const GRANT_USAGE =
  "Usage: bun scripts/grant-pilot.ts --root <stack root> (--email <address> | --user-id <id>) [--count <1-10>]";

type GrantTarget =
  { by: "email"; email: string } | { by: "id"; userId: string };
type GrantArgs = {
  /** The stack's root directory, which holds control.db. */
  root: string;
  target: GrantTarget;
  count: number;
};
type ParsedGrantArgs =
  { kind: "ok"; args: GrantArgs } | { kind: "usage"; message: string };

const usage = (message: string): ParsedGrantArgs => ({
  kind: "usage",
  message: `${message}. ${GRANT_USAGE}`,
});

/** Whether `parseArgs` itself refused the arguments (an unknown flag, a missing value, a stray word). */
function isParseError(error: unknown): boolean {
  return (
    error instanceof TypeError &&
    "code" in error &&
    typeof error.code === "string" &&
    error.code.startsWith("ERR_PARSE_ARGS_")
  );
}

/** The command's arguments, or why they are wrong; reads nothing and writes nothing. */
export function parseGrantArgs(argv: readonly string[]): ParsedGrantArgs {
  let values: {
    root?: string;
    email?: string;
    "user-id"?: string;
    count?: string;
  };
  try {
    values = parseArgs({
      args: [...argv],
      options: {
        root: { type: "string" },
        email: { type: "string" },
        "user-id": { type: "string" },
        count: { type: "string", default: String(DEFAULT_GRANTS) },
      },
    }).values;
  } catch (error) {
    if (!isParseError(error)) throw error;
    return usage((error as Error).message);
  }
  if (values.root === undefined || values.root === "")
    return usage("--root is required");
  const email = values.email;
  const userId = values["user-id"];
  if ((email === undefined) === (userId === undefined))
    return usage("give exactly one of --email and --user-id");
  const count = Number(values.count);
  if (!/^\d+$/.test(values.count ?? "") || count < 1 || count > MAX_GRANTS)
    return usage(`--count is a whole number from 1 to ${MAX_GRANTS}`);
  const root = resolve(values.root);
  if (email !== undefined) {
    if (!/^[^\s@]+@[^\s@]+$/.test(email))
      return usage("--email is not an email address");
    return {
      kind: "ok",
      args: { root, target: { by: "email", email }, count },
    };
  }
  if (userId === undefined || userId === "")
    return usage("--user-id must not be empty");
  return { kind: "ok", args: { root, target: { by: "id", userId }, count } };
}

type GrantResult =
  | {
      kind: "granted";
      userId: string;
      granted: number;
      /** The person's grants no Space has used yet, including these. */
      available: number;
    }
  | { kind: "no_user" };

/**
 * Adds `count` unused grants for a person who has signed in, in one transaction. Better Auth keeps emails as
 * entered at the provider, so the lookup ignores case.
 */
export function grantPilot(
  control: Database,
  target: r<GrantTarget>,
  count: number,
  now: number,
): GrantResult {
  const grant = control.transaction((): GrantResult => {
    const user =
      target.by === "email"
        ? control
            .query('SELECT id FROM "user" WHERE lower(email) = lower(?)')
            .get(target.email)
        : control
            .query('SELECT id FROM "user" WHERE id = ?')
            .get(target.userId);
    if (user === null) return { kind: "no_user" };
    const userId = (user as { id: string }).id;
    const insert = control.query(
      "INSERT INTO pilot_grants (id, tenant_id, issued_at, consumed_group_id) VALUES (?, ?, ?, NULL)",
    );
    for (let grantNumber = 0; grantNumber < count; grantNumber++)
      insert.run(`owner-grant-${randomUUID()}`, userId, now);
    const available = control
      .query(
        "SELECT COUNT(*) AS n FROM pilot_grants WHERE tenant_id = ? AND consumed_group_id IS NULL",
      )
      .get(userId) as { n: number };
    return { kind: "granted", userId, granted: count, available: available.n };
  });
  return grant();
}
