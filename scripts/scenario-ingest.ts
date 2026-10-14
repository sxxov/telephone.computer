import { CONTROL_RUNTIME_POLICY } from "@server/api/limits";
import { OPENAI_API_URL } from "@server/common/llm/openai";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { runIngestScenario } from "../tests/support/ingest-scenario";
import { SCENARIO_LLM_POLICY } from "../tests/support/ingest-llm";
import { ingestReport } from "../tests/support/ingest-scenario-report";

// Ingest scale runs and the live cost sample (P2-09, history-import.md's 100k and 1M milestones), outside `ci`:
//   bun --no-env-file scripts/scenario-ingest.ts --messages 100000 [--root <dir>] [--report <file>]
//   bun --env-file=<.env> scripts/scenario-ingest.ts --live --messages 20000 --windows 200 --windows-per-chat 25
// A run imports synthetic WhatsApp-shaped histories end to end (fake source, local machines, two API replicas)
// with the fake model, or with --live through the real model (paid, C92; OPENAI_API_KEY, stopped at --budget-usd).
// It prints and writes the cost model's figures: wall time, peak memory, worker→API calls, control and tenant DB
// round trips, machine-seconds, model calls and tokens, all per 1,000 messages. Its databases go under --root
// (TEST_TMP) and are deleted when it ends.

const USAGE =
  "Usage: bun scripts/scenario-ingest.ts --messages <n> [--tenants <n>] [--chats-per-tenant <n>] [--seed <n>] [--machines <n>] [--root <dir>] [--report <file>] [--memories-per-message <x>] [--live --windows <n> --windows-per-chat <n> --budget-usd <n>]";
// One tenant per 50,000 messages (a heavy WhatsApp user's whole history), at least four.
const MESSAGES_PER_TENANT = 50_000;
const DEFAULT_BUDGET_USD = 1;

function count(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) throw new Error(USAGE);
  return parsed;
}

function options() {
  const { values } = parseArgs({
    options: {
      messages: { type: "string" },
      tenants: { type: "string" },
      "chats-per-tenant": { type: "string" },
      seed: { type: "string" },
      machines: { type: "string" },
      root: { type: "string" },
      report: { type: "string" },
      live: { type: "boolean", default: false },
      windows: { type: "string" },
      "windows-per-chat": { type: "string" },
      "budget-usd": { type: "string" },
      "memories-per-message": { type: "string" },
    },
  });
  const messages = count(values.messages, 0);
  if (messages === 0) throw new Error(USAGE);
  return { values, messages };
}

function model(
  live: boolean,
  budgetUsd: number,
  memoriesPerMessage: string | undefined,
) {
  if (!live)
    return {
      llm: {
        kind: "fake" as const,
        // A live sample's measured yield, so the fake fills tenant databases as the real model would.
        policy: {
          ...SCENARIO_LLM_POLICY,
          ...(memoriesPerMessage === undefined
            ? {}
            : { memoriesPerMessage: Number(memoriesPerMessage) }),
        },
      },
    };
  const apiKey = process.env.OPENAI_API_KEY;
  if (apiKey === undefined || apiKey === "")
    throw new Error("--live needs OPENAI_API_KEY (bun --env-file=<.env>)");
  return {
    llm: { kind: "live" as const, baseUrl: OPENAI_API_URL, apiKey },
    budgetMicros: Math.round(budgetUsd * 1_000_000),
  };
}

const { values, messages } = options();
if (values.root !== undefined) {
  mkdirSync(values.root, { recursive: true });
  process.env.TEST_TMP = resolve(values.root);
}
const budgetUsd = Number(values["budget-usd"] ?? DEFAULT_BUDGET_USD);
const result = await runIngestScenario(
  {
    seed: count(values.seed, 2026),
    tenants: count(
      values.tenants,
      Math.max(4, Math.round(messages / MESSAGES_PER_TENANT)),
    ),
    chatsPerTenant: count(values["chats-per-tenant"], 30),
    messages,
    maxMachines: count(values.machines, 8),
    apiKills: 0,
    workerKills: false,
    // Production leases and sweeps, so heartbeats and background control-DB calls come at their real rates.
    leaseMs: CONTROL_RUNTIME_POLICY.workerLeaseMs,
    sweepMs: CONTROL_RUNTIME_POLICY.sweepMs,
    countRoundTrips: true,
    checkLeaks: false,
    ...model(values.live, budgetUsd, values["memories-per-message"]),
    ...(values.live
      ? {
          sample: {
            windows: count(values["windows"], 200),
            windowsPerChat: count(values["windows-per-chat"], 25),
          },
        }
      : {}),
  },
  6 * 3_600_000,
);
const report = ingestReport(result);
const text = JSON.stringify(report, null, 2);
if (values.report !== undefined) writeFileSync(values.report, `${text}\n`);
process.stdout.write(`${text}\n`);
