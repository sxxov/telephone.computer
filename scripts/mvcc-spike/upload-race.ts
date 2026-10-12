import assert from "node:assert/strict";
import type { ControlDb } from "@server/common/control-db/client";
import { createDeviceQueries } from "@server/common/control-db/queries/devices";
import { createUploadLockQueries } from "@server/common/control-db/queries/upload-locks";
import type {
  AcquireUploadLockResult,
  RenewUploadLockResult,
  ReleaseUploadLockResult,
} from "@common/contracts/http/upload-locks";
import { createSeededJobRandom } from "../../tests/support/job-fixture";
import { measureControlWrites } from "./write-metrics";
import {
  settleConcurrent,
  type MvccClock,
  type MvccFixtures,
} from "./fixtures";
import {
  MVCC_SEED,
  MVCC_UPLOAD_RACE_CHATS,
  MVCC_UPLOAD_RACE_ROUNDS,
  MVCC_UPLOAD_RACE_ROUND_MS,
  MVCC_UPLOAD_RACE_TTL_MS,
  MVCC_UPLOAD_RACE_MIN_DELAY_MS,
  MVCC_UPLOAD_RACE_DELAY_RANGE_MS,
  MVCC_UPLOAD_RACE_RENEW_PROBABILITY,
} from "./limits";

type Actor = { deviceId: string; sessionId: string };
type Grant = Extract<AcquireUploadLockResult, { kind: "granted" }>;
type Interval = {
  chatKey: string;
  deviceId: string;
  generation: number;
  start: number;
  end: number;
};
type Operation = {
  chatKey: string;
  method: "acquire" | "renew" | "release";
  generation?: number;
};
type Result =
  AcquireUploadLockResult | RenewUploadLockResult | ReleaseUploadLockResult;
type RaceState = {
  intervals: Interval[];
  renewals: number;
  releases: number;
  busy: number;
  latencies: number[];
};
type Locks = ReturnType<typeof createUploadLockQueries>;

async function runRequests<T>(work: r<readonly (() => Promise<T>)[]>) {
  return settleConcurrent(
    work.map(async (run) => {
      const started = performance.now();
      const result = await run();
      return { result, durationMs: performance.now() - started };
    }),
  );
}

async function registerActors(
  controls: readonly ControlDb[],
  context: r<MvccFixtures>,
  clock: r<MvccClock>,
  signal: AbortSignal,
) {
  const userId = context.users[0]!.userId;
  const results = await runRequests(
    controls.map(
      (control, index) => () =>
        createDeviceQueries(control, clock).register(
          userId,
          context.sessions[0]![index]!.id,
          { installationId: `mvcc-race-${index}` },
          signal,
        ),
    ),
  );
  return results.map(({ result }, index): Actor => {
    assert.equal(result.kind, "registered");
    if (result.kind !== "registered")
      throw new Error("MVCC upload race device did not register");
    return {
      deviceId: result.deviceId,
      sessionId: context.sessions[0]![index]!.id,
    };
  });
}

function observe(
  state: wr<RaceState>,
  actor: r<Actor>,
  operation: r<Operation>,
  result: r<Result>,
  now: number,
): Grant | undefined {
  if (operation.method === "acquire") {
    assert(result.kind === "granted" || result.kind === "chat_upload_locked");
    if (result.kind === "chat_upload_locked") {
      assert(result.expiresAt > now);
      state.busy++;
      return;
    }
    assert.equal(result.expiresAt, now + MVCC_UPLOAD_RACE_TTL_MS);
    state.intervals.push({
      chatKey: operation.chatKey,
      deviceId: actor.deviceId,
      generation: result.generation,
      start: now,
      end: result.expiresAt,
    });
    return {
      kind: "granted",
      generation: result.generation,
      expiresAt: result.expiresAt,
    };
  }
  const interval = state.intervals.find(
    (item) =>
      item.chatKey === operation.chatKey &&
      item.deviceId === actor.deviceId &&
      item.generation === operation.generation,
  );
  assert(interval !== undefined);
  assert(interval.end > now);
  assert.equal(result.kind, "ok");
  if (operation.method === "renew") {
    assert(result.kind === "ok" && "expiresAt" in result);
    assert.equal(result.expiresAt, now + MVCC_UPLOAD_RACE_TTL_MS);
    assert(result.expiresAt > interval.end);
    interval.end = result.expiresAt;
    state.renewals++;
  } else {
    interval.end = now;
    state.releases++;
  }
}

function perform(
  locks: r<Locks>,
  actor: r<Actor>,
  owner: string,
  operation: r<Operation>,
  signal: AbortSignal,
) {
  if (operation.method === "acquire")
    return locks.acquire(
      owner,
      actor.sessionId,
      actor.deviceId,
      operation.chatKey,
      signal,
    );
  assert(operation.generation !== undefined);
  return operation.method === "renew"
    ? locks.renew(
        owner,
        actor.sessionId,
        actor.deviceId,
        operation.chatKey,
        operation.generation,
        signal,
      )
    : locks.release(
        owner,
        actor.sessionId,
        actor.deviceId,
        operation.chatKey,
        operation.generation,
        signal,
      );
}

async function runRound(
  locks: r<readonly Locks[]>,
  actors: r<readonly Actor[]>,
  context: r<MvccFixtures>,
  clock: r<MvccClock>,
  state: wr<RaceState>,
  random: r<() => number>,
  round: number,
  signal: AbortSignal,
) {
  const now = clock.now();
  const pairs = locks.length / 2;
  const operations: Operation[] = locks.map((_, index) => ({
    chatKey:
      context.chatKeys[
        (round * pairs + Math.floor(index / 2)) % MVCC_UPLOAD_RACE_CHATS
      ]!,
    method: "acquire",
  }));
  const replies = await runRequests<Result>(
    locks.map(
      (lock, index) => () =>
        perform(
          lock,
          actors[index]!,
          context.users[0]!.userId,
          operations[index]!,
          signal,
        ),
    ),
  );
  const grants = replies.map((reply, index) => {
    state.latencies.push(reply.durationMs);
    return observe(
      state,
      actors[index]!,
      operations[index]!,
      reply.result,
      now,
    );
  });
  const delay =
    MVCC_UPLOAD_RACE_MIN_DELAY_MS +
    Math.floor(random() * MVCC_UPLOAD_RACE_DELAY_RANGE_MS);
  clock.advance(delay);
  const changes: Operation[] = grants.map((grant, index) => ({
    chatKey: operations[index]!.chatKey,
    method:
      grant === undefined
        ? "acquire"
        : random() < MVCC_UPLOAD_RACE_RENEW_PROBABILITY
          ? "renew"
          : "release",
    ...(grant === undefined ? {} : { generation: grant.generation }),
  }));
  const changed = await runRequests<Result>(
    locks.map(
      (lock, index) => () =>
        perform(
          lock,
          actors[index]!,
          context.users[0]!.userId,
          changes[index]!,
          signal,
        ),
    ),
  );
  for (const [index, reply] of changed.entries()) {
    state.latencies.push(reply.durationMs);
    observe(state, actors[index]!, changes[index]!, reply.result, clock.now());
  }
  clock.advance(MVCC_UPLOAD_RACE_ROUND_MS - delay);
}

function verifyIntervals(
  state: r<RaceState>,
  chatKeys: readonly string[],
  writers: number,
  start: number,
) {
  assert.equal(
    new Set(state.intervals.map((interval) => interval.chatKey)).size,
    MVCC_UPLOAD_RACE_CHATS,
  );
  for (const chatKey of chatKeys) {
    const grants = state.intervals
      .filter((interval) => interval.chatKey === chatKey)
      .sort(
        (left, right) =>
          left.start - right.start || left.generation - right.generation,
      );
    assert(grants.length > 1);
    for (let index = 1; index < grants.length; index++) {
      assert(
        grants[index]!.start >= grants[index - 1]!.end,
        "Granted upload-lock intervals overlap",
      );
      assert(
        grants[index]!.generation > grants[index - 1]!.generation,
        "Reacquisition did not advance its generation",
      );
    }
  }
  const initial = state.intervals.filter(
    (interval) => interval.start === start,
  );
  assert.equal(initial.length, Math.min(writers / 2, MVCC_UPLOAD_RACE_CHATS));
  assert.equal(
    new Set(initial.map((interval) => interval.chatKey)).size,
    initial.length,
  );
  assert(initial.every((interval) => interval.end > start));
  assert(state.renewals > 0);
  assert(state.releases > 0);
  assert(state.busy > 0);
  return initial.length;
}

async function verifyPersistedLocks(
  control: ControlDb,
  owner: string,
  intervals: r<readonly Interval[]>,
) {
  const persisted = await control.db
    .selectFrom("upload_locks")
    .select(["chat_key", "generation"])
    .where("tenant_id", "=", owner)
    .execute();
  assert.equal(persisted.length, MVCC_UPLOAD_RACE_CHATS);
  for (const row of persisted)
    assert.equal(
      row.generation,
      Math.max(
        ...intervals
          .filter((interval) => interval.chatKey === row.chat_key)
          .map((interval) => interval.generation),
      ),
    );
}

export async function runUploadRace(
  controls: readonly ControlDb[],
  context: r<MvccFixtures>,
  clock: r<MvccClock>,
  signal: AbortSignal,
) {
  assert.equal(context.chatKeys.length, MVCC_UPLOAD_RACE_CHATS);
  const counters = controls.map(() => ({
    attempts: 0,
    conflicts: 0,
    backoffMs: 0,
  }));
  const measured = controls.map((control, index) =>
    measureControlWrites(control, counters[index]!, MVCC_SEED + index),
  );
  const actors = await registerActors(measured, context, clock, signal);
  assert.equal(
    new Set(actors.map((actor) => actor.deviceId)).size,
    controls.length,
  );
  const locks = measured.map((control) =>
    createUploadLockQueries(control, clock, { ttlMs: MVCC_UPLOAD_RACE_TTL_MS }),
  );
  const state: RaceState = {
    intervals: [],
    renewals: 0,
    releases: 0,
    busy: 0,
    latencies: [],
  };
  const started = performance.now();
  const logicalStart = clock.now();
  const random = createSeededJobRandom(MVCC_SEED);
  for (let round = 0; round < MVCC_UPLOAD_RACE_ROUNDS; round++)
    await runRound(locks, actors, context, clock, state, random, round, signal);
  const durationMs = performance.now() - started;
  const logicalDurationMs = clock.now() - logicalStart;
  assert.equal(
    logicalDurationMs,
    MVCC_UPLOAD_RACE_ROUNDS * MVCC_UPLOAD_RACE_ROUND_MS,
  );
  const parallelChats = verifyIntervals(
    state,
    context.chatKeys,
    controls.length,
    logicalStart,
  );
  await verifyPersistedLocks(
    controls[0]!,
    context.users[0]!.userId,
    state.intervals,
  );
  const latencies = state.latencies.sort((left, right) => left - right);
  return {
    topology: "independent_connections_one_process",
    seed: MVCC_SEED,
    writers: controls.length,
    chats: MVCC_UPLOAD_RACE_CHATS,
    logicalDurationMs,
    requests: latencies.length,
    grants: state.intervals.length,
    renewals: state.renewals,
    releases: state.releases,
    busy: state.busy,
    parallelChats,
    intervalsOverlap: false,
    durationMs,
    writeAttempts: counters.reduce(
      (total, counter) => total + counter.attempts,
      0,
    ),
    conflicts: counters.reduce(
      (total, counter) => total + counter.conflicts,
      0,
    ),
    latencyP50Ms: latencies[Math.ceil(latencies.length * 0.5) - 1]!,
    latencyP95Ms: latencies[Math.ceil(latencies.length * 0.95) - 1]!,
  };
}
