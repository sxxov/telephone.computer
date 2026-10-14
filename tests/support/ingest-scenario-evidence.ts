import { type } from "arktype";
import { existsSync, readFileSync } from "node:fs";

// What the ingest load test observes while it runs (P2-09): worker reports
// (boots with their scratch marker, windows, kills), the worker→API calls the
// private proxy forwards, model calls from the workers' content-free
// `llm.call` lines, and the replicas' DB round-trip counts.

export const WorkerReport = type({
  event: "'booted' | 'window' | 'worker_kill'",
  bootId: "string",
  jobId: "string",
  pid: "number",
  at: "number",
  "marker?": "string | null",
  "first?": "boolean",
  "port?": "number",
  "attempt?": "number",
  "window?": "string",
  "point?": "string",
  "maxRssKb?": "number",
});
export type WorkerReport = typeof WorkerReport.infer;
const ExitRecord = type({
  bootId: "string",
  jobId: "string",
  code: "number",
  startedAt: "number",
  exitedAt: "number",
  maxRssKb: "number",
});
const LlmCall = type({
  event: "'llm.call'",
  task: "string",
  kind: "string",
  count: "number",
  durationMs: "number",
  costMicros: "number",
  "code?": "string",
});
const RoundTripLine = type({
  event: "'db.round_trips'",
  pid: "number",
  maxRssKb: "number",
  control: {
    calls: "number",
    rowsWritten: "number",
    byScope: "Record<string, number>",
  },
  tenant: {
    calls: "number",
    rowsWritten: "number",
    byScope: "Record<string, number>",
  },
});
type RoundTrips = (typeof RoundTripLine.infer)["control"];
type TaskCalls = {
  calls: number;
  requests: number;
  costMicros: number;
  durations: number[];
  failures: Record<string, number>;
};

/**
 * Worker reports over HTTP. The first window report of a boot means its
 * worker claimed and listens: the source connects to it then.
 */
export function startWorkerEvidence(
  connect: (jobId: string, port: number) => Promise<void>,
) {
  const reports: WorkerReport[] = [];
  const streams: Promise<void>[] = [];
  const failures: unknown[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (request) => {
      const report = WorkerReport.assert(await request.json());
      reports.push(report);
      if (report.event === "window" && report.first === true)
        streams.push(
          connect(report.jobId, report.port!).catch((error: unknown) => {
            failures.push(error);
          }),
        );
      return new Response(null, { status: 204 });
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}/`,
    reports,
    failures,
    /** Resolves once every stream the source opened has closed. */
    settled: () => Promise.allSettled(streams),
    stop: () => server.stop(true),
  };
}

/** Each worker's exit record: when it started and stopped, and its peak memory. */
export function exitRecords(file: string) {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => ExitRecord.assert(JSON.parse(line)));
}

/** Aggregates the replica and worker output lines the scenario needs, without keeping them. */
export function createLineStats(samples: readonly string[]) {
  const llm = new Map<string, TaskCalls>();
  // Each replica process prints running totals; the last line of each counts.
  const roundTrips = new Map<
    number,
    { control: RoundTrips; tenant: RoundTrips; maxRssKb: number }
  >();
  const leaks: string[] = [];
  return {
    llm,
    leaks,
    /** What the model calls cost so far, known or reserved. */
    costMicros: () =>
      [...llm.values()].reduce((sum, entry) => sum + entry.costMicros, 0),
    onLine(text: string) {
      for (const sample of samples)
        if (text.includes(sample)) leaks.push(text.slice(0, 120));
      if (text.includes('"event":"llm.call"')) {
        const line = LlmCall.assert(JSON.parse(text));
        const entry = llm.get(line.task) ?? {
          calls: 0,
          requests: 0,
          costMicros: 0,
          durations: [],
          failures: {},
        };
        entry.calls += 1;
        entry.requests += line.count;
        entry.costMicros += line.costMicros;
        entry.durations.push(line.durationMs);
        if (line.kind !== "ok") {
          const key = `${line.kind}:${line.code ?? ""}`;
          entry.failures[key] = (entry.failures[key] ?? 0) + 1;
        }
        llm.set(line.task, entry);
      } else if (text.includes('"event":"db.round_trips"')) {
        const line = RoundTripLine.assert(JSON.parse(text));
        roundTrips.set(line.pid, {
          control: line.control,
          tenant: line.tenant,
          maxRssKb: line.maxRssKb,
        });
      }
    },
    roundTrips() {
      const empty = () => ({
        calls: 0,
        rowsWritten: 0,
        byScope: {} as Record<string, number>,
      });
      const total = {
        control: empty(),
        tenant: empty(),
        replicas: roundTrips.size,
        replicaMaxRssKb: 0,
      };
      for (const counts of roundTrips.values()) {
        for (const kind of ["control", "tenant"] as const) {
          const sum = total[kind];
          sum.calls += counts[kind].calls;
          sum.rowsWritten += counts[kind].rowsWritten;
          for (const [scope, calls] of Object.entries(counts[kind].byScope))
            sum.byScope[scope] = (sum.byScope[scope] ?? 0) + calls;
        }
        total.replicaMaxRssKb = Math.max(
          total.replicaMaxRssKb,
          counts.maxRssKb,
        );
      }
      return total;
    },
  };
}
export type LineStats = ReturnType<typeof createLineStats>;

/** Worker→API calls by route, as the private proxy forwards them. */
export function createApiCalls() {
  const calls: Record<string, number> = {};
  return {
    calls,
    onRequest(path: string) {
      const route = path.split("/").at(-1) ?? path;
      calls[route] = (calls[route] ?? 0) + 1;
    },
  };
}

export function percentile(values: readonly number[], share: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[
    Math.min(sorted.length - 1, Math.floor(share * sorted.length))
  ]!;
}
