import { SetupSummaryFact } from "@common/contracts/http/device-setup";
import type { Database } from "bun:sqlite";
import { type } from "arktype";
import { resolve } from "node:path";
import { parseArgs } from "node:util";

// The operator view of the devices' setup summaries (FT-08, C131; scripts/device-setup-report.ts): the facts
// that are stuck or failing, one row per fact, read from a control DB file. The summaries hold fact ids,
// states, reason codes, counts and times only (the API's schema keeps anything else out), and this view
// prints only those fields and the ids that locate the device: no email, no model, no chat.

/** How many facts one run lists when --limit is not given, and the most it may list. */
const DEFAULT_LIMIT = 200;
const MAX_LIMIT = 1000;

const REPORT_USAGE =
  "Usage: bun scripts/device-setup-report.ts --db <path of control.db> [--limit <1-1000>]";

type ReportArgs = { db: string; limit: number };
type ParsedReportArgs =
  { kind: "ok"; args: ReportArgs } | { kind: "usage"; message: string };

const usage = (message: string): ParsedReportArgs => ({
  kind: "usage",
  message: `${message}. ${REPORT_USAGE}`,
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

/** The command's arguments, or why they are wrong; reads nothing. */
export function parseReportArgs(argv: readonly string[]): ParsedReportArgs {
  let values: { db?: string; limit?: string };
  try {
    values = parseArgs({
      args: [...argv],
      options: {
        db: { type: "string" },
        limit: { type: "string", default: String(DEFAULT_LIMIT) },
      },
    }).values;
  } catch (error) {
    if (!isParseError(error)) throw error;
    return usage((error as Error).message);
  }
  if (values.db === undefined || values.db === "")
    return usage("--db is required");
  const limit = Number(values.limit);
  if (!/^\d+$/.test(values.limit ?? "") || limit < 1 || limit > MAX_LIMIT)
    return usage(`--limit is a whole number from 1 to ${MAX_LIMIT}`);
  return { kind: "ok", args: { db: resolve(values.db), limit } };
}

/** One stuck or failing fact of one device's connection, with where it came from. */
type SetupProblem = {
  deviceId: string;
  userId: string;
  network: string;
  /** When the API stored this connection's summary. */
  reportedAt: number;
  fact: SetupSummaryFact;
};

export type SetupReport = {
  problems: readonly SetupProblem[];
  /** More facts matched than `limit`; the rest are not listed. */
  truncated: boolean;
  /** Stored facts that no longer match the summary schema, counted and never printed. */
  unreadable: number;
};

const Row = type({
  device_id: "string",
  user_id: "string",
  network: "string",
  reported_at: "number",
  fact: "string",
});

/**
 * The facts of devices that are not revoked whose state is `failing` or that
 * are past their budget (`stuck`), most recently reported first, at most
 * `limit` of them. A device's summary is a JSON object keyed by network; each
 * network holds the connection's checklist.
 */
export function listSetupProblems(
  control: Database,
  limit: number,
): SetupReport {
  const rows = control
    .query(
      `SELECT devices.id AS device_id, devices.user_id AS user_id, network.key AS network,
         json_extract(network.value, '$.reportedAt') AS reported_at, fact.value AS fact
       FROM devices, json_each(devices.setup_summary) AS network,
         json_each(network.value, '$.facts') AS fact
       WHERE devices.revoked_at IS NULL AND devices.setup_summary IS NOT NULL
         AND (json_extract(fact.value, '$.state') = 'failing' OR json_extract(fact.value, '$.stuck') = 1)
       ORDER BY reported_at DESC, devices.id, network.key, fact.key
       LIMIT ?`,
    )
    .all(limit + 1);
  const problems: SetupProblem[] = [];
  let unreadable = 0;
  for (const raw of rows.slice(0, limit)) {
    const row = Row(raw);
    const fact = row instanceof type.errors ? undefined : parseFact(row.fact);
    if (row instanceof type.errors || fact === undefined) {
      unreadable++;
      continue;
    }
    problems.push({
      deviceId: row.device_id,
      userId: row.user_id,
      network: row.network,
      reportedAt: row.reported_at,
      fact,
    });
  }
  return { problems, truncated: rows.length > limit, unreadable };
}

/** A stored fact read back through the schema it was written under; undefined when it no longer matches. */
function parseFact(json: string): SetupSummaryFact | undefined {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
  const fact = SetupSummaryFact(value);
  return fact instanceof type.errors ? undefined : fact;
}
