import type { ControlDb } from "@server/common/control-db/client";
import { AppError } from "@server/common/platform/errors";
import { sql } from "kysely";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { parseArgs } from "node:util";

// The pilot-grant operator command (plan064 UI-10 part 2, scripts/grant-pilot.ts). Real billing is not
// available, so a person creates a Space from an operator grant (docs/requirements/identity-and-billing.md):
// a `pilot_grants` row in the control DB, checked server-side when the Space is created, which the app asks
// for with EXPO_PUBLIC_PILOT_GRANTS=1 (P3-19). A grant is not a client-side bypass and is consumed by one Space.
// The command reaches the control DB through the API's own client (`openControlDb`), either the owner-run stack's
// file or a remote database such as staging's (C133), so one grant path serves both.

/** How many grants one run adds when --count is not given, and the most it may add. */
const DEFAULT_GRANTS = 1;
const MAX_GRANTS = 10;

const GRANT_USAGE =
  "Usage: bun scripts/grant-pilot.ts (--root <stack root> | --remote-env <api.env>) (--email <address> | --user-id <id>) [--count <1-10>]";

type GrantTarget =
  { by: "email"; email: string } | { by: "id"; userId: string };
/** Where the control DB is: the owner-run stack's file, or the remote database an api.env names. */
export type GrantDatabase =
  | {
      kind: "local";
      /** The stack's root directory, which holds control.db. */
      root: string;
    }
  | {
      kind: "remote";
      /** An env file with CONTROL_DB_URL and CONTROL_DB_AUTH_TOKEN, such as .secrets/staging/api.env. */
      envFile: string;
    };
type GrantArgs = {
  database: GrantDatabase;
  target: GrantTarget;
  count: number;
};
type GrantUsage = { kind: "usage"; message: string };
type ParsedGrantArgs = { kind: "ok"; args: GrantArgs } | GrantUsage;

const usage = (message: string): GrantUsage => ({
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
    "remote-env"?: string;
    email?: string;
    "user-id"?: string;
    count?: string;
  };
  try {
    values = parseArgs({
      args: [...argv],
      options: {
        root: { type: "string" },
        "remote-env": { type: "string" },
        email: { type: "string" },
        "user-id": { type: "string" },
        count: { type: "string", default: String(DEFAULT_GRANTS) },
      },
    }).values;
  } catch (error) {
    if (!isParseError(error)) throw error;
    return usage((error as Error).message);
  }
  const database = parseDatabase(values.root, values["remote-env"]);
  if (database.kind === "usage") return database;
  const email = values.email;
  const userId = values["user-id"];
  if ((email === undefined) === (userId === undefined))
    return usage("give exactly one of --email and --user-id");
  const count = Number(values.count);
  if (!/^\d+$/.test(values.count ?? "") || count < 1 || count > MAX_GRANTS)
    return usage(`--count is a whole number from 1 to ${MAX_GRANTS}`);
  if (email !== undefined) {
    if (!/^[^\s@]+@[^\s@]+$/.test(email))
      return usage("--email is not an email address");
    return {
      kind: "ok",
      args: {
        database: database.database,
        target: { by: "email", email },
        count,
      },
    };
  }
  if (userId === undefined || userId === "")
    return usage("--user-id must not be empty");
  return {
    kind: "ok",
    args: { database: database.database, target: { by: "id", userId }, count },
  };
}

/** The control DB the flags name: exactly one of --root and --remote-env. */
function parseDatabase(
  root: string | undefined,
  remoteEnv: string | undefined,
):
  { kind: "ok"; database: GrantDatabase } | { kind: "usage"; message: string } {
  if ((root === undefined) === (remoteEnv === undefined))
    return usage("give exactly one of --root and --remote-env");
  if (root !== undefined) {
    if (root === "") return usage("--root must not be empty");
    return { kind: "ok", database: { kind: "local", root: resolve(root) } };
  }
  if (remoteEnv === undefined || remoteEnv === "")
    return usage("--remote-env must not be empty");
  return {
    kind: "ok",
    database: { kind: "remote", envFile: resolve(remoteEnv) },
  };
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
export async function grantPilot(
  control: ControlDb,
  target: r<GrantTarget>,
  count: number,
  now: number,
): Promise<GrantResult> {
  const users = control.db.selectFrom("user").select("id");
  const user = await (
    target.by === "email"
      ? users.where(sql<boolean>`lower(email) = lower(${target.email})`)
      : users.where("id", "=", target.userId)
  ).executeTakeFirst();
  if (user === undefined) return { kind: "no_user" };
  const userId = user.id;
  const grants = Array.from({ length: count }, () => ({
    id: `owner-grant-${randomUUID()}`,
    tenant_id: userId,
    issued_at: now,
    consumed_group_id: null,
  }));
  // One write transaction: the grants and the count that includes them.
  const [, unused] = await control.batch([
    control.db.insertInto("pilot_grants").values(grants),
    control.db
      .selectFrom("pilot_grants")
      .select(sql<number>`COUNT(*)`.as("n"))
      .where("tenant_id", "=", userId)
      .where("consumed_group_id", "is", null),
  ]);
  const available = unused?.rows[0]?.n;
  if (typeof available !== "number")
    throw new AppError("grant_pilot_count_unreadable", {});
  return { kind: "granted", userId, granted: count, available };
}
