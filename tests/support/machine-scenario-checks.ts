import { expect } from "bun:test";
import type { WorkerReport } from "./machine-evidence";
import type { RegistryEvent, runMachineScenario } from "./machine-scenario";

type Result = Awaited<ReturnType<typeof runMachineScenario>>;
type Boot = { machineId: string; bootId: string; seq: number };

function byBoot(reports: r<readonly WorkerReport[]>, event: string) {
  const found = new Map<string, r<WorkerReport>[]>();
  for (const report of reports.filter((entry) => entry.event === event))
    found.set(report.bootId, [...(found.get(report.bootId) ?? []), report]);
  return found;
}

/** The provider pool never holds more machines than the cap, in registry write order. */
function maxConcurrentMachines(registry: readonly RegistryEvent[]) {
  let live = 0;
  let maximum = 0;
  for (const event of registry) {
    if (event.kind === "created") live += 1;
    if (event.kind === "destroyed") live -= 1;
    maximum = Math.max(maximum, live);
  }
  return maximum;
}

function bootsByMachine(registry: readonly RegistryEvent[]) {
  const machines = new Map<string, Boot[]>();
  for (const event of registry) {
    if (event.kind !== "booted" || event.boot_id === null) continue;
    const boots = machines.get(event.machine_id) ?? [];
    boots.push({
      machineId: event.machine_id,
      bootId: event.boot_id,
      seq: event.seq,
    });
    machines.set(event.machine_id, boots);
  }
  return machines;
}

function checkJobs(result: r<Result>) {
  expect(result.jobs).toHaveLength(result.input.jobs);
  for (const job of result.jobs) {
    expect(job.state).toBe("succeeded");
    expect(job.attempt).toBe(job.id === result.held ? 2 : 1);
  }
  expect(result.jobs.find((job) => job.id === result.held)?.error_code).toBe(
    "lease_expired",
  );
  // A worker reports before its commit; a recreate may kill it before its
  // post-commit report, so the control DB, not that report, proves completion.
  const completing = result.reports.filter(
    (report) => report.event === "completing",
  );
  expect(new Set(completing.map((report) => report.jobId)).size).toBe(
    completing.length,
  );
  expect(completing).toHaveLength(result.input.jobs);
  expect(
    result.reports
      .filter((report) => report.event === "completed")
      .every((report) => report.state === "ok"),
  ).toBe(true);
  expect(result.reports.some((report) => report.event === "unclaimed")).toBe(
    false,
  );
}

function checkPool(result: r<Result>) {
  expect(maxConcurrentMachines(result.registry)).toBe(result.input.maxMachines);
  const claims = result.reports.filter((report) => report.event === "claimed");
  expect(
    Math.max(...claims.map((report) => report.liveRows ?? 0)),
  ).toBeLessThanOrEqual(result.input.maxMachines);
  expect(result.liveRows).toBeLessThanOrEqual(result.input.maxMachines);
}

/**
 * Each boot runs at most one job; a machine boots again only after its previous
 * job was completing (or, once, after the deliberate kill); every boot starts on
 * an empty scratch directory with a new boot id.
 */
function checkMachines(result: r<Result>) {
  const booted = byBoot(result.reports, "booted");
  const claimed = byBoot(result.reports, "claimed");
  const completing = byBoot(result.reports, "completing");
  const boots = [...bootsByMachine(result.registry).values()];
  const allBoots = boots.flat();
  expect(new Set(allBoots.map((boot) => boot.bootId)).size).toBe(
    allBoots.length,
  );
  for (const boot of allBoots) {
    expect(booted.get(boot.bootId)).toHaveLength(1);
    expect(booted.get(boot.bootId)![0]!.marker).toBeNull();
    expect((claimed.get(boot.bootId) ?? []).length).toBeLessThanOrEqual(1);
  }
  for (const sequence of boots) {
    for (const [index, boot] of sequence.slice(0, -1).entries()) {
      const next = booted.get(sequence[index + 1]!.bootId)![0]!;
      const done = completing.get(boot.bootId)?.[0];
      if (boot.bootId === result.holding.bootId) continue;
      expect(done).toBeDefined();
      expect(done!.at).toBeLessThan(next.at);
    }
  }
}

function checkAssignments(result: r<Result>) {
  const booted = byBoot(result.reports, "booted");
  const fromBoots = [...bootsByMachine(result.registry).values()]
    .flat()
    .map((boot) => `${boot.machineId}:${booted.get(boot.bootId)![0]!.jobId}`)
    .sort();
  const assigned = result.apiEvents
    .filter((event) => event.event === "machine.assigned")
    .map((event) => `${event.machineId}:${event.jobId}`)
    .sort();
  expect(assigned).toEqual(fromBoots);
  const perJob = new Map<string, number>();
  for (const pair of assigned) {
    const jobId = pair.slice(pair.indexOf(":") + 1);
    perJob.set(jobId, (perJob.get(jobId) ?? 0) + 1);
  }
  for (const jobId of result.jobIds)
    expect(perJob.get(jobId)).toBe(jobId === result.held ? 2 : 1);
}

function checkKilled(result: r<Result>) {
  const held = result.reports.filter((report) => report.jobId === result.held);
  const first = held.find(
    (report) => report.event === "claimed" && report.attempt === 1,
  );
  const last = held.find((report) => report.event === "completing");
  expect(first?.bootId).toBe(result.holding.bootId);
  expect(last?.attempt).toBe(2);
  expect(last?.bootId).not.toBe(first?.bootId);
  expect(
    result.apiEvents.some(
      (event) => event.event === "job.reap" && event.count === 1,
    ),
  ).toBe(true);
}

export function checkMachineScenario(result: r<Result>) {
  for (const exit of result.exits) {
    expect(exit.status).toBe("fulfilled");
    if (exit.status !== "fulfilled") continue;
    expect(exit.value.code).toBe(0);
    expect(exit.value.stderr).toBe("");
  }
  expect(result.apiEvents.filter((event) => event.level === "error")).toEqual(
    [],
  );
  checkJobs(result);
  checkPool(result);
  checkMachines(result);
  checkAssignments(result);
  checkKilled(result);
}
