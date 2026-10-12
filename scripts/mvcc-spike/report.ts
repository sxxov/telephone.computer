import { type } from "arktype";
import {
  MVCC_ERROR_CAUSE_DEPTH,
  MVCC_SEED,
  MVCC_STAGE_TIMEOUT_MS,
} from "./limits";

export const SpikeError = type({
  "+": "reject",
  chain: type({
    "+": "reject",
    errorClass: "string",
    message: "string",
    code: "string | number | null",
  })
    .array()
    .atMostLength(MVCC_ERROR_CAUSE_DEPTH),
  truncated: "boolean",
});
export type SpikeError = typeof SpikeError.infer;

export function describeError(error: unknown): SpikeError {
  const chain: SpikeError["chain"] = [];
  let current = error;
  for (let depth = 0; depth < MVCC_ERROR_CAUSE_DEPTH; depth++) {
    const code =
      typeof current === "object" && current !== null && "code" in current
        ? current.code
        : null;
    chain.push({
      errorClass: current instanceof Error ? current.name : typeof current,
      message: current instanceof Error ? current.message : String(current),
      code: typeof code === "string" || typeof code === "number" ? code : null,
    });
    current = current instanceof Error ? current.cause : undefined;
    if (current === undefined) break;
  }
  return { chain, truncated: current !== undefined };
}

type StageIdentity = {
  stage: string;
  engine: "libsql" | "turso_mvcc" | "shared";
  writers?: number;
};
export type StageObservation = {
  exitCode: 0 | 1;
  metrics: Record<string, unknown>;
};
type StageFact = StageIdentity & {
  status: "passed" | "failed" | "not_run";
  exitCode: 0 | 1 | null;
  error: SpikeError | null;
  reason?: string;
};

export function createSpikeReport() {
  const startedAt = new Date().toISOString();
  const facts: StageFact[] = [];
  const metrics: (StageIdentity & {
    durationMs: number;
    observations: Record<string, unknown>;
  })[] = [];

  async function run(
    identity: r<StageIdentity>,
    work: r<(signal: AbortSignal) => Promise<StageObservation>>,
  ): Promise<boolean> {
    const started = performance.now();
    const signal = AbortSignal.timeout(MVCC_STAGE_TIMEOUT_MS);
    try {
      const observation = await work(signal);
      signal.throwIfAborted();
      facts.push({
        ...identity,
        status: observation.exitCode === 0 ? "passed" : "failed",
        exitCode: observation.exitCode,
        error: null,
      });
      metrics.push({
        ...identity,
        durationMs: performance.now() - started,
        observations: observation.metrics,
      });
      return observation.exitCode === 0;
    } catch (error) {
      facts.push({
        ...identity,
        status: "failed",
        exitCode: 1,
        error: describeError(error),
      });
      metrics.push({
        ...identity,
        durationMs: performance.now() - started,
        observations: {},
      });
      return false;
    }
  }

  function skip(identity: r<StageIdentity>, reason: string): void {
    facts.push({
      ...identity,
      status: "not_run",
      exitCode: null,
      error: null,
      reason,
    });
  }

  function finish() {
    return {
      schemaVersion: 1,
      startedAt,
      finishedAt: new Date().toISOString(),
      seed: MVCC_SEED,
      facts: {
        topology: {
          connectionSuites: "independent_connections_one_process",
          nativeProbe: "independent_processes_one_local_file",
        },
        candidate: "@tursodatabase/database@0.8.2",
        productionDriver: "@libsql/client",
        stages: facts,
      },
      metrics,
      inferences: [],
      uncertainties: [
        "Local connection-level evidence does not establish hosted process-level behavior.",
        "Production driver adoption requires P1-02c and the owner's decision.",
      ],
    };
  }
  return { run, skip, finish };
}
