import assert from "node:assert/strict";
import type { ControlDb } from "@server/common/control-db/client";
import { createSeededJobRandom } from "../../tests/support/job-fixture";
import {
  settleConcurrent,
  type MvccClock,
  type MvccFixtures,
} from "./fixtures";
import type {
  RemotePeers,
  RemoteOperation,
  RemoteResult,
} from "./remote-process-runner";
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
type Operation = {
  chatKey: string;
  method: "acquire" | "renew" | "release";
  generation?: number;
};
type Interval = {
  chatKey: string;
  deviceId: string;
  generation: number;
  start: number;
  end: number;
};
type State = {
  intervals: Interval[];
  renewals: number;
  releases: number;
  busy: number;
  latencies: number[];
  attempts: number;
  conflicts: number;
};
type Grant = Extract<RemoteResult, { kind: "granted" }>;

async function registerActors(
  peers: RemotePeers,
  fixture: r<MvccFixtures>,
  now: number,
) {
  const replies = await settleConcurrent(
    peers.map((peer, index) =>
      peer.request(
        {
          kind: "register",
          userId: fixture.users[0]!.userId,
          sessionId: fixture.sessions[0]![index]!.id,
          installationId: `hosted-upload-${index}`,
        },
        now,
      ),
    ),
  );
  const actors = replies.map((reply, index): Actor => {
    assert(reply.result.kind === "registered");
    return {
      deviceId: reply.result.deviceId,
      sessionId: fixture.sessions[0]![index]!.id,
    };
  });
  assert.equal(
    new Set(actors.map((actor) => actor.deviceId)).size,
    peers.length,
  );
  return actors;
}

function observe(
  state: wr<State>,
  actor: r<Actor>,
  operation: r<Operation>,
  result: r<RemoteResult>,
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
    return result;
  }
  const interval = state.intervals.find(
    (item) =>
      item.chatKey === operation.chatKey &&
      item.deviceId === actor.deviceId &&
      item.generation === operation.generation,
  );
  assert(interval !== undefined && interval.end > now);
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

function lockOperation(
  actor: r<Actor>,
  userId: string,
  operation: r<Operation>,
): RemoteOperation {
  return { kind: "lock", ...actor, userId, ...operation };
}

async function round(
  peers: RemotePeers,
  actors: r<readonly Actor[]>,
  fixture: r<MvccFixtures>,
  clock: r<MvccClock>,
  state: wr<State>,
  random: r<() => number>,
  index: number,
) {
  const pairs = peers.length / 2;
  const owner = fixture.users[0]!.userId;
  const operations: Operation[] = peers.map((_, writer) => ({
    method: "acquire",
    chatKey:
      fixture.chatKeys[
        (index * pairs + Math.floor(writer / 2)) % MVCC_UPLOAD_RACE_CHATS
      ]!,
  }));
  const replies = await settleConcurrent(
    peers.map((peer, writer) =>
      peer.request(
        lockOperation(actors[writer]!, owner, operations[writer]!),
        clock.now(),
      ),
    ),
  );
  const grants = replies.map((reply, writer) => {
    state.latencies.push(reply.durationMs);
    state.attempts += reply.attempts;
    state.conflicts += reply.conflicts;
    return observe(
      state,
      actors[writer]!,
      operations[writer]!,
      reply.result,
      clock.now(),
    );
  });
  const delay =
    MVCC_UPLOAD_RACE_MIN_DELAY_MS +
    Math.floor(random() * MVCC_UPLOAD_RACE_DELAY_RANGE_MS);
  clock.advance(delay);
  const changes: Operation[] = grants.map((grant, writer) => ({
    chatKey: operations[writer]!.chatKey,
    method:
      grant === undefined
        ? "acquire"
        : random() < MVCC_UPLOAD_RACE_RENEW_PROBABILITY
          ? "renew"
          : "release",
    ...(grant === undefined ? {} : { generation: grant.generation }),
  }));
  const changed = await settleConcurrent(
    peers.map((peer, writer) =>
      peer.request(
        lockOperation(actors[writer]!, owner, changes[writer]!),
        clock.now(),
      ),
    ),
  );
  for (const [writer, reply] of changed.entries()) {
    state.latencies.push(reply.durationMs);
    state.attempts += reply.attempts;
    state.conflicts += reply.conflicts;
    observe(
      state,
      actors[writer]!,
      changes[writer]!,
      reply.result,
      clock.now(),
    );
  }
  clock.advance(MVCC_UPLOAD_RACE_ROUND_MS - delay);
}

function verifyIntervals(
  state: r<State>,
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
        "Hosted upload-lock intervals overlap",
      );
      assert(
        grants[index]!.generation > grants[index - 1]!.generation,
        "Hosted upload-lock generation did not advance",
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
  assert(state.renewals > 0 && state.releases > 0 && state.busy > 0);
  return initial.length;
}

async function expiredTakeover(
  peers: RemotePeers,
  actors: r<readonly Actor[]>,
  fixture: r<MvccFixtures>,
  clock: r<MvccClock>,
  state: wr<State>,
) {
  const chatKey = fixture.chatKeys[0]!;
  const prior = state.intervals
    .filter((interval) => interval.chatKey === chatKey)
    .sort((left, right) => right.generation - left.generation)[0]!;
  const oldWriter = actors.findIndex(
    (actor) => actor.deviceId === prior.deviceId,
  );
  assert(oldWriter >= 0);
  clock.set(
    Math.max(clock.now(), ...state.intervals.map((interval) => interval.end)),
  );
  const operation: Operation = { method: "acquire", chatKey };
  const writer = (oldWriter + 1) % peers.length;
  const taken = await peers[writer]!.request(
    lockOperation(actors[writer]!, fixture.users[0]!.userId, operation),
    clock.now(),
  );
  assert(taken.result.kind === "granted");
  assert.equal(taken.result.generation, prior.generation + 1);
  observe(state, actors[writer]!, operation, taken.result, clock.now());
  const stale = await peers[oldWriter]!.request(
    lockOperation(actors[oldWriter]!, fixture.users[0]!.userId, {
      method: "renew",
      chatKey,
      generation: prior.generation,
    }),
    clock.now(),
  );
  assert.deepEqual(stale.result, { kind: "lost" });
  return { expiredTakeovers: 1, staleRenewalsFenced: 1 };
}

async function verifyPersisted(
  control: ControlDb,
  fixture: r<MvccFixtures>,
  intervals: r<readonly Interval[]>,
) {
  const rows = await control.db
    .selectFrom("upload_locks")
    .select(["chat_key", "generation", "device_id", "expires_at"])
    .where("tenant_id", "=", fixture.users[0]!.userId)
    .execute();
  assert.equal(rows.length, MVCC_UPLOAD_RACE_CHATS);
  assert.deepEqual(
    new Set(rows.map((row) => row.chat_key)),
    new Set(fixture.chatKeys),
  );
  for (const row of rows) {
    const latest = intervals
      .filter((interval) => interval.chatKey === row.chat_key)
      .sort((left, right) => right.generation - left.generation)[0]!;
    assert.equal(row.generation, latest.generation);
    assert.equal(row.device_id, latest.deviceId);
    assert.equal(row.expires_at, latest.end);
  }
}

export async function processUploadIntervals(
  peers: RemotePeers,
  control: ControlDb,
  fixture: r<MvccFixtures>,
  clock: r<MvccClock>,
) {
  assert.equal(fixture.chatKeys.length, MVCC_UPLOAD_RACE_CHATS);
  const actors = await registerActors(peers, fixture, clock.now());
  const state: State = {
    intervals: [],
    renewals: 0,
    releases: 0,
    busy: 0,
    latencies: [],
    attempts: 0,
    conflicts: 0,
  };
  const start = clock.now();
  const started = performance.now();
  const random = createSeededJobRandom(MVCC_SEED);
  for (let index = 0; index < MVCC_UPLOAD_RACE_ROUNDS; index++)
    await round(peers, actors, fixture, clock, state, random, index);
  const logicalDurationMs = clock.now() - start;
  assert.equal(
    logicalDurationMs,
    MVCC_UPLOAD_RACE_ROUNDS * MVCC_UPLOAD_RACE_ROUND_MS,
  );
  const parallelChats = verifyIntervals(
    state,
    fixture.chatKeys,
    peers.length,
    start,
  );
  const fencing = await expiredTakeover(peers, actors, fixture, clock, state);
  verifyIntervals(state, fixture.chatKeys, peers.length, start);
  await verifyPersisted(control, fixture, state.intervals);
  const latencies = state.latencies.sort((left, right) => left - right);
  return {
    seed: MVCC_SEED,
    writers: peers.length,
    chats: fixture.chatKeys.length,
    logicalDurationMs,
    requests: latencies.length,
    grants: state.intervals.length,
    renewals: state.renewals,
    releases: state.releases,
    busy: state.busy,
    parallelChats,
    intervalsOverlap: false,
    durationMs: performance.now() - started,
    writeAttempts: state.attempts,
    conflicts: state.conflicts,
    latencyP50Ms: latencies[Math.ceil(latencies.length * 0.5) - 1]!,
    latencyP95Ms: latencies[Math.ceil(latencies.length * 0.95) - 1]!,
    ...fencing,
  };
}
