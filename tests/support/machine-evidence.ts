import { type } from "arktype";

export const WorkerReport = type({
  event:
    "'booted' | 'claimed' | 'holding' | 'completing' | 'completed' | 'unclaimed'",
  bootId: "string",
  pid: "number.integer",
  at: "number",
  "jobId?": "string",
  "machineId?": "string",
  "attempt?": "number.integer",
  "marker?": "string | null",
  "envKeys?": "string[]",
  "state?": "string",
  "liveRows?": "number.integer",
});
export type WorkerReport = typeof WorkerReport.infer;

/** Collects worker reports over HTTP so tests wait on events, not on output pipes. */
export function startEvidence() {
  const reports: WorkerReport[] = [];
  const changed = new EventTarget();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (request) => {
      reports.push(WorkerReport.assert(await request.json()));
      changed.dispatchEvent(new Event("changed"));
      return new Response(null, { status: 204 });
    },
  });
  function waitFor(
    matches: (reports: readonly WorkerReport[]) => boolean,
    signal: AbortSignal,
  ): Promise<void> {
    signal.throwIfAborted();
    if (matches(reports)) return Promise.resolve();
    const result = Promise.withResolvers<void>();
    const check = () => {
      if (matches(reports)) result.resolve();
    };
    const abort = () => result.reject(signal.reason);
    changed.addEventListener("changed", check);
    signal.addEventListener("abort", abort, { once: true });
    return result.promise.finally(() => {
      changed.removeEventListener("changed", check);
      signal.removeEventListener("abort", abort);
    });
  }
  return {
    url: `http://127.0.0.1:${server.port}/report`,
    reports,
    changed,
    waitFor,
    cleanup: () => server.stop(true),
  };
}
