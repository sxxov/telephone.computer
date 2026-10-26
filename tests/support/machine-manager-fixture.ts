import type {
  FlyMachines,
  Machine,
  WorkerMachineConfig,
} from "@server/api/adapters/fly-machines";
import type { LlmBudget } from "@server/api/llm-budget";
import { startMachineManager } from "@server/api/schedulers/machine-manager";
import { createMachineQueries } from "@server/common/control-db/queries/machines";
import { assignmentOrder } from "@server/common/jobs/assignment-order";
import { AppError } from "@server/common/platform/errors";
import { createRegistry } from "@server/common/platform/metrics";
import { makeJobFixture } from "./job-fixture";

export const CAPABILITY_SECRET = "capability-secret-for-local-tests-only";
/** The model endpoint and key a pool passes to workers whose steps never call a model. */
export const UNUSED_WORKER_LLM = {
  baseUrl: "http://127.0.0.1:9/v1/",
  apiKey: "synthetic-openai-key",
} as const;
const DEFAULT_HISTORY_CAP = 2;
/** The production kind order with a per-tenant history cap of two. */
export const TEST_ORDER = assignmentOrder(DEFAULT_HISTORY_CAP);

type FakeCall = {
  operation: string;
  id: string;
  config?: r<WorkerMachineConfig>;
};

/** An in-process Machines API double that records each call and can fail one. */
export function createFakeMachines() {
  const machines = new Map<string, Machine>();
  const calls: FakeCall[] = [];
  const failures: string[] = [];
  let ids = 0;
  let versions = 0;
  function record(operation: string, id: string) {
    calls.push({ operation, id });
    const failure = failures.indexOf(operation);
    if (failure >= 0) {
      failures.splice(failure, 1);
      throw new AppError("fly_machines_unavailable", {});
    }
  }
  const api: FlyMachines = {
    async create(name, config) {
      record("create", name);
      calls.at(-1)!.config = config;
      const machine = {
        id: `m${++ids}`,
        name,
        state: "created",
        instanceId: null,
      };
      machines.set(machine.id, machine);
      return { ...machine };
    },
    async update(id, config) {
      record("update", id);
      calls.at(-1)!.config = config;
      const machine = machines.get(id);
      if (machine === undefined)
        throw new AppError("fly_machine_not_found", {});
      machine.instanceId = `v${++versions}`;
      machine.state = "started";
      return { ...machine };
    },
    async get(id) {
      record("get", id);
      const machine = machines.get(id);
      return machine === undefined ? null : { ...machine };
    },
    async waitFor(id) {
      record("wait", id);
    },
    async destroy(id) {
      record("destroy", id);
      machines.delete(id);
    },
    async list() {
      record("list", "");
      return [...machines.values()].map((machine) => ({ ...machine }));
    },
  };
  return {
    api,
    machines,
    calls,
    failNext: (operation: string) => {
      failures.push(operation);
    },
  };
}

/** OpenAI's spend limit as the manager sees it; a test moves it. */
type LimitPhase = Awaited<ReturnType<LlmBudget["phase"]>>;
/** The budget the manager asks for OpenAI's spend limit: open until a test moves it. */
function movableLimit() {
  let phase: LimitPhase = { kind: "open" };
  return {
    budget: { phase: () => Promise.resolve(phase) },
    set: (next: r<LimitPhase>) => {
      phase = next;
    },
  };
}
type Policy = Parameters<typeof startMachineManager>[0]["pool"]["policy"];
type Logged = (Record<string, string | number | undefined> & {
  event: string;
})[];

function waitForLog(
  lines: readonly string[],
  changed: EventTarget,
  matches: (logged: r<Logged>) => boolean,
): Promise<void> {
  const events = () => lines.map((line) => JSON.parse(line) as Logged[number]);
  const signal = AbortSignal.timeout(10_000);
  if (matches(events())) return Promise.resolve();
  const result = Promise.withResolvers<void>();
  const check = () => {
    if (matches(events())) result.resolve();
  };
  const abort = () =>
    result.reject(new Error(`Timed out; log:\n${lines.join("")}`));
  changed.addEventListener("log", check);
  signal.addEventListener("abort", abort, { once: true });
  return result.promise.finally(() => {
    changed.removeEventListener("log", check);
    signal.removeEventListener("abort", abort);
  });
}

/** A manager over a fake Machines API; tests that seed state first pass `start: false`. */
export async function makeMachineManagerFixture(
  policy: r<Partial<Policy>> = {},
  start = true,
) {
  const changed = new EventTarget();
  const enqueued = new EventTarget();
  const fixture = await makeJobFixture({
    onLog: () => changed.dispatchEvent(new Event("log")),
    onEnqueued: () => enqueued.dispatchEvent(new Event("enqueued")),
  });
  const fake = createFakeMachines();
  const registry = createRegistry();
  const ticks = new EventTarget();
  const controller = new AbortController();
  let manager: ReturnType<typeof startMachineManager> | undefined;
  const limit = movableLimit();
  const launch = () => {
    manager = startMachineManager({
      queries: createMachineQueries(
        fixture.control,
        assignmentOrder(
          policy.maxRunningHistoryJobsPerTenant ?? DEFAULT_HISTORY_CAP,
        ),
      ),
      pool: {
        machines: fake.api,
        image: "registry.example/worker@sha256:0",
        apiPrivateUrl: "http://127.0.0.1:8081",
        capabilitySecret: CAPABILITY_SECRET,
        llm: UNUSED_WORKER_LLM,
        policy: {
          maxMachines: 2,
          startTimeoutMs: 60_000,
          idleTtlMs: 600_000,
          reconcileMs: 600_000,
          assignBatchSize: 16,
          capabilityTtlMs: 600_000,
          jobPort: 8080,
          guest: { cpu_kind: "shared", cpus: 1, memory_mb: 1024 },
          deviceConnectTimeoutMs: 60_000,
          streamTicketTtlMs: 30_000,
          streamTicketPurgeBatch: 100,
          maxRunningHistoryJobsPerTenant: 2,
          ...policy,
        },
      },
      budget: limit.budget,
      clock: fixture.clock,
      registry,
      ticks,
      enqueued,
      signal: controller.signal,
      logger: fixture.logger,
    });
    return manager;
  };
  if (start) launch();
  const events = () =>
    fixture.lines.map((line) => JSON.parse(line) as Logged[number]);
  return {
    ...fixture,
    fake,
    registry,
    start: launch,
    setLimit: limit.set,
    sweep: () => manager?.sweep(),
    events,
    until: (matches: (logged: r<Logged>) => boolean) =>
      waitForLog(fixture.lines, changed, matches),
    count: (event: string) =>
      events().filter((entry) => entry.event === event).length,
    tick: () => ticks.dispatchEvent(new Event("tick")),
    cleanup: async () => {
      controller.abort(new AppError("shutdown", {}));
      await manager?.stop();
      await fixture.cleanup();
    },
  };
}
