import { type } from "arktype";
import type { Engine } from "./resources";
import { MVCC_ERROR_CAUSE_DEPTH, MVCC_SEED } from "./limits";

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
  engine: Engine | "shared";
  writers?: number;
};
export type StageObservation = {
  exitCode: 0 | 1;
  metrics: Record<string, unknown>;
};
type StageFact = StageIdentity & {
  status: "passed" | "failed" | "not_run";
  exitCode: 0 | 1 | null;
  timeoutMs: number;
  error: SpikeError | null;
  reason?: string;
};

export function createSpikeReport(
  policy: r<{
    stageTimeoutMs: (engine: Engine | "shared") => number;
    candidate: string;
    topology: { connectionSuites: string; nativeProbe: string };
    uncertainties: readonly string[];
  }>,
) {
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
    const timeoutMs = policy.stageTimeoutMs(identity.engine);
    const signal = AbortSignal.timeout(timeoutMs);
    let observations: Record<string, unknown> = {};
    try {
      const observation = await work(signal);
      signal.throwIfAborted();
      observations = observation.metrics;
      facts.push({
        ...identity,
        status: observation.exitCode === 0 ? "passed" : "failed",
        exitCode: observation.exitCode,
        timeoutMs,
        error: null,
      });
      return observation.exitCode === 0;
    } catch (error) {
      facts.push({
        ...identity,
        status: "failed",
        exitCode: 1,
        timeoutMs,
        error: describeError(error),
      });
      return false;
    } finally {
      metrics.push({
        ...identity,
        durationMs: performance.now() - started,
        observations,
      });
    }
  }

  function skip(identity: r<StageIdentity>, reason: string): void {
    facts.push({
      ...identity,
      status: "not_run",
      exitCode: null,
      timeoutMs: policy.stageTimeoutMs(identity.engine),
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
        topology: policy.topology,
        candidate: policy.candidate,
        productionDriver: "@libsql/client",
        stages: facts,
      },
      metrics,
      inferences: [],
      uncertainties: policy.uncertainties,
    };
  }
  return { run, skip, finish };
}
