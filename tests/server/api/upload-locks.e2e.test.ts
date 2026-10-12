import {
  AcquireUploadLockResult,
  InvalidUploadLockRequest,
  RenewUploadLockResult,
  ReleaseUploadLockResult,
} from "@common/contracts/http/upload-locks";
import { RegisterDeviceResult } from "@common/contracts/http/devices";
import { parseResponse } from "@common/contracts/parse-response";
import { type } from "arktype";
import { expect, test } from "bun:test";
import {
  spawnUploadLocksApi,
  spawnUploadLocksCaller,
} from "../../support/upload-locks-process";
import type { UploadLocksEvent } from "../../support/upload-locks-events";

type Api = Awaited<ReturnType<typeof spawnUploadLocksApi>>;
type Session = Awaited<ReturnType<Api["session"]>>;
type Caller = Awaited<ReturnType<typeof spawnUploadLocksCaller>>;
type HttpReply = Extract<UploadLocksEvent, { event: "response" }>;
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
  method: "POST" | "PUT" | "DELETE";
  generation?: number;
};

const seed = 1082026;

async function acquire(request: r<Session>, chatKey: string) {
  const response = await request(`/v2/chats/${chatKey}/upload-lock`, {});
  const result = parseResponse(AcquireUploadLockResult, await response.json());
  if (result instanceof type.errors || result.kind === "unsupported")
    throw new Error("Invalid acquire response");
  return { status: response.status, result };
}

async function register(request: r<Session>, installationId: string) {
  const response = await request("/v2/devices", { installationId });
  expect(response.status).toBe(201);
  const result = parseResponse(RegisterDeviceResult, await response.json());
  if (result instanceof type.errors || result.kind !== "registered")
    throw new Error("Expected registered device");
  return result.deviceId;
}

test("HTTP locks require a registered session and isolate unknown and other-user chats", async () => {
  const api = await spawnUploadLocksApi();
  try {
    const chatKey = api.chatKeys[0]!;
    expect(await acquire(api.anonymous, chatKey)).toEqual({
      status: 401,
      result: { kind: "unauthenticated" },
    });
    const request = await api.session();
    const unregisteredMe = await request("/v2/me");
    expect(unregisteredMe.status).toBe(200);
    await unregisteredMe.arrayBuffer();
    expect(await acquire(request, chatKey)).toEqual({
      status: 409,
      result: { kind: "device_registration_required" },
    });
    await register(request, "registered-owner");
    expect(await acquire(request, "f".repeat(64))).toEqual({
      status: 404,
      result: { kind: "unknown_chat" },
    });
    const other = await api.session(1);
    await register(other, "registered-member");
    expect(await acquire(other, chatKey)).toEqual({
      status: 404,
      result: { kind: "unknown_chat" },
    });
    expect((await acquire(request, chatKey)).result.kind).toBe("granted");
    const independentOwner = await api.session(2);
    await register(independentOwner, "independent-tenant-phone");
    expect((await acquire(independentOwner, chatKey)).result.kind).toBe(
      "granted",
    );
    const holdingMe = await request("/v2/me");
    expect(holdingMe.status).toBe(200);
    await holdingMe.arrayBuffer();
  } finally {
    await api.cleanup();
  }
});

test("HTTP validation rejects unknown bodies, query keys and invalid generations before changing locks", async () => {
  const api = await spawnUploadLocksApi();
  try {
    const request = await api.session();
    await register(request, "validation-owner");
    const path = `/v2/chats/${api.chatKeys[0]!}/upload-lock`;
    for (const [route, body, method] of [
      [path, { extra: true }, "POST"],
      [path + "?extra=1", {}, "POST"],
      [path, { generation: 0 }, "PUT"],
      [path, { generation: -1 }, "DELETE"],
      [path, { generation: 1.5 }, "PUT"],
      [path, { generation: "1" }, "DELETE"],
      [path, { generation: Number.MAX_SAFE_INTEGER + 1 }, "PUT"],
      [path, { generation: 1, extra: true }, "DELETE"],
      ["/v2/chats/not-a-chat-key/upload-lock", {}, "POST"],
    ] as const) {
      const response = await request(route, body, method);
      expect(response.status).toBe(400);
      expect(
        parseResponse(InvalidUploadLockRequest, await response.json()),
      ).toEqual({ kind: "invalid_request" });
    }
    expect(
      await api.control.db.selectFrom("upload_locks").selectAll().execute(),
    ).toHaveLength(0);
  } finally {
    await api.cleanup();
  }
});

test("independent chats stay concurrent while expiry, generation fencing and release work over HTTP", async () => {
  const api = await spawnUploadLocksApi();
  try {
    const first = await api.session();
    const second = await api.session();
    await Promise.all([
      register(first, "first-phone"),
      register(second, "second-phone"),
    ]);
    const [one, two] = await Promise.all([
      acquire(first, api.chatKeys[0]!),
      acquire(second, api.chatKeys[1]!),
    ]);
    if (one.result.kind !== "granted" || two.result.kind !== "granted")
      throw new Error("Expected independent grants");
    expect(one.result.expiresAt).toBe(2000);
    expect(two.result.expiresAt).toBe(2000);
    expect(await acquire(second, api.chatKeys[0]!)).toEqual({
      status: 409,
      result: { kind: "chat_upload_locked", expiresAt: 2000 },
    });
    const path = `/v2/chats/${api.chatKeys[0]!}/upload-lock`;
    const wrongDevice = await second(
      path,
      { generation: one.result.generation },
      "PUT",
    );
    expect(wrongDevice.status).toBe(409);
    expect(
      parseResponse(RenewUploadLockResult, await wrongDevice.json()),
    ).toEqual({ kind: "lost" });
    await api.advance(1000);
    const takeover = await acquire(second, api.chatKeys[0]!);
    if (takeover.result.kind !== "granted")
      throw new Error("Expected expired takeover");
    expect(takeover.result.generation).toBeGreaterThan(one.result.generation);
    const stale = await first(
      path,
      { generation: one.result.generation },
      "PUT",
    );
    expect(stale.status).toBe(409);
    expect(parseResponse(RenewUploadLockResult, await stale.json())).toEqual({
      kind: "lost",
    });
    const release = await second(
      path,
      { generation: takeover.result.generation },
      "DELETE",
    );
    expect(release.status).toBe(200);
    expect(
      parseResponse(ReleaseUploadLockResult, await release.json()),
    ).toEqual({ kind: "ok" });
    const regained = await acquire(first, api.chatKeys[0]!);
    if (regained.result.kind !== "granted")
      throw new Error("Expected released grant");
    expect(regained.result.generation).toBeGreaterThan(
      takeover.result.generation,
    );
  } finally {
    await api.cleanup();
  }
});

test("a holder can release after paid eligibility is removed while acquisition and renewal refuse", async () => {
  const api = await spawnUploadLocksApi();
  try {
    const request = await api.session();
    await register(request, "eligibility-owner");
    const grant = await acquire(request, api.chatKeys[0]!);
    if (grant.result.kind !== "granted")
      throw new Error("Expected eligible grant");
    await api.control.db
      .updateTable("entitlements")
      .set({ active: 0 })
      .where("group_id", "=", api.groupId)
      .execute();
    const path = `/v2/chats/${api.chatKeys[0]!}/upload-lock`;
    const renew = await request(
      path,
      { generation: grant.result.generation },
      "PUT",
    );
    expect(renew.status).toBe(403);
    expect(parseResponse(RenewUploadLockResult, await renew.json())).toEqual({
      kind: "not_entitled",
    });
    expect(await acquire(request, api.chatKeys[1]!)).toEqual({
      status: 403,
      result: { kind: "not_entitled" },
    });
    const release = await request(
      path,
      { generation: grant.result.generation },
      "DELETE",
    );
    expect(release.status).toBe(200);
    expect(
      parseResponse(ReleaseUploadLockResult, await release.json()),
    ).toEqual({ kind: "ok" });
  } finally {
    await api.cleanup();
  }
});

function seededRandom(initial: number) {
  let state = initial;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

function observe(
  intervals: wr<Interval[]>,
  caller: r<Pick<Caller, "deviceId">>,
  operation: r<Operation>,
  reply: r<HttpReply>,
  now: number,
): Grant | undefined {
  if (operation.method === "POST") {
    const result = parseResponse(AcquireUploadLockResult, reply.body);
    if (
      result instanceof type.errors ||
      (result.kind !== "granted" && result.kind !== "chat_upload_locked")
    )
      throw new Error("Unexpected concurrent acquisition result");
    expect(reply.status).toBe(result.kind === "granted" ? 200 : 409);
    if (result.kind === "chat_upload_locked") return;
    expect(result.expiresAt).toBeGreaterThan(now);
    intervals.push({
      chatKey: operation.chatKey,
      deviceId: caller.deviceId,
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
  const interval = intervals.find(
    (item) =>
      item.chatKey === operation.chatKey &&
      item.deviceId === caller.deviceId &&
      item.generation === operation.generation,
  );
  if (interval === undefined) throw new Error("Missing observed grant");
  if (operation.method === "PUT") {
    const result = parseResponse(RenewUploadLockResult, reply.body);
    if (result instanceof type.errors || result.kind !== "ok")
      throw new Error("Unexpected renewal result");
    expect(reply.status).toBe(200);
    expect(interval.end).toBeGreaterThan(now);
    expect(result.expiresAt).toBeGreaterThan(interval.end);
    interval.end = result.expiresAt;
  } else {
    expect(parseResponse(ReleaseUploadLockResult, reply.body)).toEqual({
      kind: "ok",
    });
    expect(reply.status).toBe(200);
    interval.end = now;
  }
}

async function runRound(
  api: r<Pick<Api, "chatKeys" | "advance">>,
  callers: r<readonly Caller[]>,
  intervals: wr<Interval[]>,
  random: r<() => number>,
  round: number,
  now: number,
) {
  const operations: Operation[] = callers.map((_, index) => ({
    chatKey: api.chatKeys[(round % 4) * 5 + Math.floor(index / 2)]!,
    method: "POST",
  }));
  const replies = await Promise.all(
    callers.map((caller, index) =>
      caller.request(operations[index]!.chatKey, "POST"),
    ),
  );
  const grants = replies.map((reply, index) =>
    observe(intervals, callers[index]!, operations[index]!, reply, now),
  );
  expect(grants.filter((grant) => grant !== undefined)).toHaveLength(5);
  const delay = 100 + Math.floor(random() * 800);
  const changedAt = await api.advance(delay);
  const changes: Operation[] = grants.map((grant, index) => ({
    chatKey: operations[index]!.chatKey,
    method: grant === undefined ? "POST" : random() < 0.7 ? "PUT" : "DELETE",
    ...(grant === undefined ? {} : { generation: grant.generation }),
  }));
  const changed = await Promise.all(
    callers.map((caller, index) => {
      const operation = changes[index]!;
      return caller.request(
        operation.chatKey,
        operation.method,
        operation.generation,
      );
    }),
  );
  for (const [index, reply] of changed.entries())
    observe(intervals, callers[index]!, changes[index]!, reply, changedAt);
  return api.advance(1000 - delay);
}

function assertIntervals(
  intervals: r<readonly Interval[]>,
  chatKeys: readonly string[],
) {
  expect(new Set(intervals.map((interval) => interval.chatKey)).size).toBe(20);
  for (const chatKey of chatKeys) {
    const grants = intervals
      .filter((interval) => interval.chatKey === chatKey)
      .sort((a, b) => a.start - b.start || a.generation - b.generation);
    expect(grants.length).toBeGreaterThan(1);
    for (let index = 1; index < grants.length; index++) {
      expect(grants[index]!.start).toBeGreaterThanOrEqual(
        grants[index - 1]!.end,
      );
      expect(grants[index]!.generation).toBeGreaterThan(
        grants[index - 1]!.generation,
      );
    }
  }
  const initial = intervals.filter((interval) => interval.start === 1000);
  expect(new Set(initial.map((interval) => interval.chatKey)).size).toBe(5);
  expect(initial.every((interval) => interval.end > 1000)).toBe(true);
}

test("10 real HTTP client processes race 20 chats through 30,000 ms of seeded logical time without overlapping grants", async () => {
  const started = performance.now();
  process.stdout.write(
    JSON.stringify({
      event: "test.upload_locks",
      kind: `seed-${seed}`,
      count: 10,
    }) + "\n",
  );
  const api = await spawnUploadLocksApi(20);
  const callers: Caller[] = [];
  try {
    const launched = await Promise.allSettled(
      Array.from({ length: 10 }, async (_, index) => {
        const caller = await spawnUploadLocksCaller(
          api.origin,
          api.users[0]!.email,
          `race-phone-${index}`,
        );
        callers.push(caller);
        return caller;
      }),
    );
    const ordered = launched.map((result) => {
      if (result.status === "rejected")
        throw new Error("Concurrent caller startup failed", {
          cause: result.reason,
        });
      return result.value;
    });
    expect(callers).toHaveLength(10);
    expect(new Set(callers.map((caller) => caller.pid)).size).toBe(10);
    expect(new Set(callers.map((caller) => caller.deviceId)).size).toBe(10);
    expect(callers.every((caller) => caller.pid !== process.pid)).toBe(true);
    const intervals: Interval[] = [];
    const random = seededRandom(seed);
    let now = 1000;
    for (let round = 0; round < 30; round++)
      now = await runRound(api, ordered, intervals, random, round, now);
    expect(now - 1000).toBe(30_000);
    assertIntervals(intervals, api.chatKeys);
    expect(
      api.lines.some((line) => line.includes('"event":"upload.lock_request"')),
    ).toBe(true);
    process.stdout.write(
      JSON.stringify({
        event: "test.upload_locks",
        kind: `seed-${seed}`,
        count: intervals.length,
        durationMs: performance.now() - started,
      }) + "\n",
    );
  } finally {
    try {
      const stopped = await Promise.allSettled(
        callers.map((caller) => caller.stop()),
      );
      for (const result of stopped)
        if (result.status === "rejected")
          throw new Error("Concurrent caller cleanup failed", {
            cause: result.reason,
          });
    } finally {
      await api.cleanup();
    }
  }
}, 60_000);
