import {
  STORE_PLAN_IDS,
  STORE_PLANS,
  type PlanId,
} from "@common/contracts/plans";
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
// file or a remote database such as staging's (C133), so one grant path serves both. A grant carries a plan (BP-01,
// C134): the Space made from it has that plan's seats and monthly messages, and uses UTC calendar months because
// no store bills it. A grant is the operator's funding source, beside a store subscription's; enterprise has no
// store product, so its seats and monthly messages are given with it. `--group-id` changes an existing Space's plan
// and terms in place instead (BP-06, space-plan.ts), for example to give an enterprise Space more seats.

/** How many grants one run adds when --count is not given, and the most it may add. */
const DEFAULT_GRANTS = 1;
const MAX_GRANTS = 10;

/** The plan of a grant to a person when --plan is not given: the most generous store plan, as pilot grants had no limits. Changing a Space needs the plan said. */
const DEFAULT_PLAN = "company";

/** The longest id the command accepts for a Space: the control DB's own bound on a subject id. */
const MAX_ID_LENGTH = 256;

const GRANT_USAGE =
  "Usage: bun scripts/grant-pilot.ts (--root <stack root> | --remote-env <api.env>) (--email <address> | --user-id <id>) [--count <1-10>] [--plan <personal|team|company>] | [--plan enterprise --seats <n> --messages <n>]; or, to change a Space in place, (--root <stack root> | --remote-env <api.env>) --group-id <id> --plan <personal|team|company|enterprise> [--seats <n> --messages <n>]";

/** What a grant gives the Space made from it. */
export type GrantTerms = {
  plan: PlanId;
  seats: number;
  monthlyMessages: number;
};

/** A person who has signed in, who is given unused grants. */
type PersonTarget =
  { by: "email"; email: string } | { by: "id"; userId: string };
/** An existing Space, whose plan and terms are changed in place (BP-06, C134). */
type SpaceTarget = { by: "space"; groupId: string };
type GrantTarget = PersonTarget | SpaceTarget;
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
  /** How many grants a person is given; 1 for a Space, which is changed once. */
  count: number;
  terms: GrantTerms;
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

type Flags = {
  root?: string;
  "remote-env"?: string;
  email?: string;
  "user-id"?: string;
  "group-id"?: string;
  count?: string;
  plan?: string;
  seats?: string;
  messages?: string;
};

function readFlags(
  argv: readonly string[],
): { kind: "ok"; flags: Flags } | GrantUsage {
  try {
    const { values } = parseArgs({
      args: [...argv],
      options: {
        root: { type: "string" },
        "remote-env": { type: "string" },
        email: { type: "string" },
        "user-id": { type: "string" },
        "group-id": { type: "string" },
        count: { type: "string" },
        plan: { type: "string" },
        seats: { type: "string" },
        messages: { type: "string" },
      },
    });
    return { kind: "ok", flags: values };
  } catch (error) {
    if (!isParseError(error)) throw error;
    return usage((error as Error).message);
  }
}

/** The command's arguments, or why they are wrong; reads nothing and writes nothing. */
export function parseGrantArgs(argv: readonly string[]): ParsedGrantArgs {
  const read = readFlags(argv);
  if (read.kind === "usage") return read;
  const { flags } = read;
  const database = parseDatabase(flags.root, flags["remote-env"]);
  if (database.kind === "usage") return database;
  const target = parseTarget(flags);
  if (target.kind === "usage") return target;
  const count = parseCount(flags.count, target.target);
  if (count.kind === "usage") return count;
  const terms = parseTerms(
    flags.plan ?? (target.target.by === "space" ? undefined : DEFAULT_PLAN),
    flags.seats,
    flags.messages,
  );
  if (terms.kind === "usage") return terms;
  return {
    kind: "ok",
    args: {
      database: database.database,
      target: target.target,
      count: count.count,
      terms: terms.terms,
    },
  };
}

/** Exactly one of a person (by email or id) and a Space. */
function parseTarget(
  flags: r<Flags>,
): { kind: "ok"; target: GrantTarget } | GrantUsage {
  const email = flags.email;
  const userId = flags["user-id"];
  const groupId = flags["group-id"];
  const given = [email, userId, groupId].filter((flag) => flag !== undefined);
  if (given.length !== 1)
    return usage("give exactly one of --email, --user-id and --group-id");
  if (email !== undefined) {
    if (!/^[^\s@]+@[^\s@]+$/.test(email))
      return usage("--email is not an email address");
    return { kind: "ok", target: { by: "email", email } };
  }
  if (userId !== undefined) {
    if (userId === "") return usage("--user-id must not be empty");
    return { kind: "ok", target: { by: "id", userId } };
  }
  if (groupId === undefined || groupId === "" || groupId.length > MAX_ID_LENGTH)
    return usage("--group-id must be a Space's id");
  return { kind: "ok", target: { by: "space", groupId } };
}

/** How many grants to add: the flag, or one; a Space is changed once, so the flag is refused for it. */
function parseCount(
  text: string | undefined,
  target: r<GrantTarget>,
): { kind: "ok"; count: number } | GrantUsage {
  if (target.by === "space")
    return text === undefined
      ? { kind: "ok", count: 1 }
      : usage("--count is for grants to a person, not for --group-id");
  const count = Number(text ?? DEFAULT_GRANTS);
  if (
    !/^\d+$/.test(text ?? String(DEFAULT_GRANTS)) ||
    count < 1 ||
    count > MAX_GRANTS
  )
    return usage(`--count is a whole number from 1 to ${MAX_GRANTS}`);
  return { kind: "ok", count };
}

const positive = (text: string | undefined): number | null =>
  text !== undefined && /^[1-9]\d{0,14}$/.test(text) ? Number(text) : null;

/** The plan's terms: a store plan's are the catalogue's; enterprise's are the ones given with it. */
function parseTerms(
  plan: string | undefined,
  seats: string | undefined,
  messages: string | undefined,
): { kind: "ok"; terms: GrantTerms } | GrantUsage {
  const named = STORE_PLAN_IDS.find((id) => id === plan);
  if (named !== undefined) {
    if (seats !== undefined || messages !== undefined)
      return usage("--seats and --messages are for --plan enterprise only");
    const spec = STORE_PLANS[named];
    return {
      kind: "ok",
      terms: {
        plan: named,
        seats: spec.seats,
        monthlyMessages: spec.monthlyMessages,
      },
    };
  }
  if (plan !== "enterprise")
    return usage("--plan is personal, team, company or enterprise");
  const seatCount = positive(seats);
  const messageCount = positive(messages);
  if (seatCount === null || messageCount === null)
    return usage(
      "--plan enterprise needs --seats and --messages, whole numbers",
    );
  return {
    kind: "ok",
    terms: { plan, seats: seatCount, monthlyMessages: messageCount },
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
      plan: PlanId;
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
  target: r<PersonTarget>,
  count: number,
  terms: r<GrantTerms>,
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
    plan: terms.plan,
    seats: terms.seats,
    monthly_messages: terms.monthlyMessages,
    source: "operator" as const,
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
  return {
    kind: "granted",
    userId,
    plan: terms.plan,
    granted: count,
    available,
  };
}
