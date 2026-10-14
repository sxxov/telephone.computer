import { percentile } from "./ingest-scenario-evidence";
import type { IngestScenarioResult } from "./ingest-scenario";

// The ingest load test's numbers for the cost model (P2-09): everything per
// 1,000 message events, plus wall time and peak memory.

type Result = IngestScenarioResult;

const per1k = (value: number, messages: number) =>
  Math.round((value * 1000 * 1000) / Math.max(1, messages)) / 1000;

function byKey(
  values: r<Record<string, number>>,
  messages: number,
): Record<string, number> {
  return Object.fromEntries(
    Object.entries(values).map(([key, value]) => [key, per1k(value, messages)]),
  );
}

/** Seconds each boot lived: from process start to its exit, or to its seeded kill. */
function machineSeconds(result: r<Result>) {
  const boots = new Map<string, number>();
  for (const report of result.reports)
    if (report.event === "booted") boots.set(report.bootId, report.at);
  let ms = 0;
  for (const exit of result.exits) ms += exit.exitedAt - exit.startedAt;
  for (const report of result.reports)
    if (report.event === "worker_kill")
      ms += report.at - (boots.get(report.bootId) ?? report.at);
  return ms / 1000;
}

function workerPeakRssMb(result: r<Result>) {
  const peaks = [
    ...result.exits.map((exit) => exit.maxRssKb),
    ...result.reports.flatMap((report) =>
      report.maxRssKb === undefined ? [] : [report.maxRssKb],
    ),
  ];
  return Math.round(Math.max(0, ...peaks) / 1024);
}

function llmCalls(result: r<Result>, messages: number) {
  return Object.fromEntries(
    [...result.llm.entries()].map(([task, entry]) => [
      task,
      {
        calls: entry.calls,
        requests: entry.requests,
        callsPer1k: per1k(entry.calls, messages),
        p50Ms: percentile(entry.durations, 0.5),
        p95Ms: percentile(entry.durations, 0.95),
        failures: entry.failures,
      },
    ]),
  );
}

function usage(result: r<Result>, messages: number) {
  return result.collected.control.usage.map((row) => ({
    ...row,
    inputPer1k: per1k(row.inputTokens, messages),
    outputPer1k: per1k(row.outputTokens, messages),
    reasoningPer1k: per1k(row.reasoningTokens, messages),
    costMicrosPer1k: per1k(row.costMicros, messages),
  }));
}

/** The run's resource and cost figures, per 1,000 message events where it applies. */
export function ingestReport(result: r<Result>) {
  const messages = result.plan.counts.messages;
  const seconds = result.timing.importMs / 1000;
  const { roundTrips } = result;
  const cost = result.collected.control.usage.reduce(
    (sum, row) => sum + row.costMicros,
    0,
  );
  return {
    volume: {
      tenants: new Set(result.plan.chats.map((item) => item.chat.tenantId))
        .size,
      chats: result.plan.chats.length,
      messages,
      events: result.plan.events,
      windows: result.plan.windows,
      historyJobs: result.collected.control.jobs.length,
      counts: result.plan.counts,
      memories: result.collected.tenant.memories,
    },
    time: {
      ...result.timing,
      messagesPerSecond: Math.round(messages / Math.max(seconds, 0.001)),
      windowsPerSecond:
        Math.round((result.plan.windows / Math.max(seconds, 0.001)) * 10) / 10,
    },
    memoryMb: {
      driver: Math.round(result.driverMaxRssKb / 1024),
      replicaPeak: Math.round(roundTrips.replicaMaxRssKb / 1024),
      workerPeak: workerPeakRssMb(result),
    },
    per1k: {
      apiCalls: byKey(result.apiCalls, messages),
      apiCallsTotal: per1k(
        Object.values(result.apiCalls).reduce((a, b) => a + b, 0),
        messages,
      ),
      controlRoundTrips: per1k(roundTrips.control.calls, messages),
      controlByScope: byKey(roundTrips.control.byScope, messages),
      controlRowsWritten: per1k(roundTrips.control.rowsWritten, messages),
      tenantRoundTrips: per1k(roundTrips.tenant.calls, messages),
      tenantByScope: byKey(roundTrips.tenant.byScope, messages),
      tenantRowsWritten: per1k(roundTrips.tenant.rowsWritten, messages),
      machineSeconds: per1k(machineSeconds(result), messages),
      boots: per1k(
        result.reports.filter((report) => report.event === "booted").length,
        messages,
      ),
      costMicros: per1k(cost, messages),
      tenantBytes: per1k(result.collected.bytes.tenants, messages),
      controlBytes: per1k(result.collected.bytes.control, messages),
    },
    llm: llmCalls(result, messages),
    usage: usage(result, messages),
    costMicros: cost,
    tenantTableBytes: result.collected.tenant.tableBytes,
    commits: result.commits,
    source: result.source,
  };
}
