import { expect } from "bun:test";
import { expectedReceipts } from "./ingest-scenario-collect";
import type { WorkerReport } from "./ingest-scenario-evidence";
import type {
  IngestScenarioInput,
  IngestScenarioResult,
} from "./ingest-scenario";

// The ingest phase exit's assertions (P2-09): no cap is hit, every window is
// committed exactly once and resumes where its job left off, and every job
// attempt ran on a machine the platform recreated just for it.

type Result = IngestScenarioResult;
// Refusals that would mean a bound refused work instead of bounding it.
const CAP_CODES = new Set([
  "capacity_exhausted",
  "window_too_large",
  "invalid_window",
  "invalid_frame",
  "rate_limited",
  "context_budget_exhausted",
]);

function group<T>(items: readonly T[], key: (item: T) => string) {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const list = groups.get(key(item)) ?? [];
    list.push(item);
    groups.set(key(item), list);
  }
  return groups;
}

/** No run was refused, no job failed or was cut short, no model call was rate limited. */
export function checkNoCap(result: r<Result>) {
  const runs = result.plan.chats.reduce(
    (sum, item) => sum + item.runs.length,
    0,
  );
  expect(result.starts).toEqual({ created: runs });
  const { jobs } = result.collected.control;
  expect(jobs.filter((job) => job.state !== "succeeded")).toEqual([]);
  expect(jobs.filter((job) => CAP_CODES.has(job.error_code ?? ""))).toEqual([]);
  const truncated = jobs.reduce((sum, job) => {
    const summary = JSON.parse(job.result_summary ?? "{}") as {
      textTruncated?: number;
    };
    return sum + (summary.textTruncated ?? 0);
  }, 0);
  expect(truncated).toBe(0);
  for (const [, calls] of result.llm)
    for (const failure of Object.keys(calls.failures))
      expect(failure).not.toMatch(/rate_limited|bucket|timeout/);
  expect(result.sourceFailures.map(String)).toEqual([]);
}

/** Every planned window has exactly one receipt and one batch of memories; every run is done. */
export function checkExactlyOnce(result: r<Result>) {
  const { tenant, control } = result.collected;
  expect(tenant.receipts).toEqual(expectedReceipts(result.plan));
  expect(tenant.batches.filter((batches) => batches !== 1)).toEqual([]);
  expect(control.runs.every((run) => run.state === "done")).toBe(true);
  expect(
    control.runs.every((run) => run.windows_committed === run.windows_total),
  ).toBe(true);
  expect(
    control.runs.reduce((sum, run) => sum + run.processed_messages, 0),
  ).toBe(result.plan.events);
}

/**
 * Within an attempt, windows go in order; a retry resumes at the window in
 * flight when it died or the one after it, never earlier.
 */
function checkResumes(result: r<Result>, windows: readonly r<WorkerReport>[]) {
  const ordinal = new Map<string, number>();
  for (const item of result.plan.chats)
    for (const [index, window] of item.windows.entries())
      ordinal.set(window.digest, index);
  let resumed = 0;
  for (const reports of group(windows, (report) => report.jobId).values()) {
    const attempts = [
      ...group(reports, (report) => String(report.attempt)).entries(),
    ]
      .sort(([a], [b]) => Number(a) - Number(b))
      .map(([, list]) => list.map((report) => ordinal.get(report.window!)!));
    for (const [position, indices] of attempts.entries()) {
      expect(indices).toEqual(indices.map((_, offset) => indices[0]! + offset));
      if (position === 0) continue;
      const last = attempts[position - 1]!.at(-1)!;
      expect(indices[0]).toBeGreaterThanOrEqual(last);
      expect(indices[0]).toBeLessThanOrEqual(last + 1);
      resumed += 1;
    }
  }
  return resumed;
}

/**
 * Each boot is new (unique boot id) and found its scratch directory without
 * the marker every boot leaves, so the platform wiped it; each boot ran one
 * attempt of one job, and each attempt ran on one boot.
 */
export function checkMachines(result: r<Result>) {
  const booted = result.reports.filter((report) => report.event === "booted");
  const registryBoots = result.registry.filter(
    (event) => event.kind === "booted",
  );
  expect(new Set(registryBoots.map((event) => event.boot_id)).size).toBe(
    registryBoots.length,
  );
  const known = new Set(registryBoots.map((event) => event.boot_id));
  expect(booted.every((report) => known.has(report.bootId))).toBe(true);
  expect(booted.filter((report) => report.marker !== null)).toEqual([]);
  const windows = result.reports.filter((report) => report.event === "window");
  const bootIds = new Set(booted.map((report) => report.bootId));
  expect(windows.every((report) => bootIds.has(report.bootId))).toBe(true);
  for (const reports of group(windows, (report) => report.bootId).values())
    expect(
      new Set(reports.map((report) => `${report.jobId}:${report.attempt}`))
        .size,
    ).toBe(1);
  for (const reports of group(
    windows,
    (report) => `${report.jobId}:${report.attempt}`,
  ).values())
    expect(new Set(reports.map((report) => report.bootId)).size).toBe(1);
  return { boots: booted.length, resumed: checkResumes(result, windows) };
}

/** The phase exit: kills happened, nothing was capped, every window landed once on fresh machines. */
export function checkIngestScenario(
  result: r<Result>,
  input: r<IngestScenarioInput>,
) {
  checkNoCap(result);
  checkExactlyOnce(result);
  const machines = checkMachines(result);
  expect(result.leaks).toEqual([]);
  expect(result.collected.contentFound).toEqual([]);
  expect(result.apiKills).toHaveLength(input.apiKills);
  if (input.workerKills) {
    expect(
      result.reports.filter((report) => report.event === "worker_kill").length,
    ).toBeGreaterThan(0);
    expect(machines.resumed).toBeGreaterThan(0);
  }
  return machines;
}

/** The run's numbers for the ledger: volume, kills, boots, time and calls. */
export function scenarioSummary(
  result: r<Result>,
  machines: r<{ boots: number; resumed: number }>,
) {
  return {
    messages: result.plan.counts.messages,
    events: result.plan.events,
    chats: result.plan.chats.length,
    windows: result.plan.windows,
    jobs: result.collected.control.jobs.length,
    workerKills: result.reports.filter(
      (report) => report.event === "worker_kill",
    ).length,
    apiKills: result.apiKills.length,
    boots: machines.boots,
    resumed: machines.resumed,
    commits: result.commits,
    memories: result.collected.tenant.memories,
    timing: result.timing,
    apiCalls: result.apiCalls,
    roundTrips: {
      control: result.roundTrips.control.calls,
      tenant: result.roundTrips.tenant.calls,
    },
    contextCalls: result.source.contextCalls,
  };
}
