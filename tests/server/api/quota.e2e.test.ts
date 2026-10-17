import { ChangesResult } from "@common/contracts/http/changes";
import { QuotaExhausted } from "@common/contracts/http/errors";
import { parseResponse } from "@common/contracts/parse-response";
import type { ControlDb } from "@server/common/control-db/client";
import type { JobKind } from "@server/common/jobs/kinds";
import { type } from "arktype";
import { expect, test } from "bun:test";
import { sql } from "kysely";
import { deviceWindows, startRun } from "../../support/history-device";
import { holdUploadLock } from "../../support/window-streams";
import {
  fakeMachines,
  startWorkerApi,
  type WorkerApi,
} from "../../support/worker-api";
import {
  SYNTHETIC_CHAT,
  chatKeyOf,
  registerDevice,
  syntheticEvents,
  windowDescriptor,
} from "../../support/worker-device";

// A Space's monthly message quota and import gift through the HTTP API (BP-03, C134): work is accepted while the
// Space has messages left, refused with `quota_exhausted` and a Retry-After until its period ends when it has
// none, and told to the members' devices through the change feed; an upgrade or a new period accepts again.

const CHAT = chatKeyOf(SYNTHETIC_CHAT);
const DAY_MS = 24 * 60 * 60 * 1000;
/** The harness clock starts in January 1970, so the period ends at the start of February. */
const PERIOD_END = Date.UTC(1970, 1, 1);
const signal = new AbortController().signal;
type Session = Awaited<ReturnType<WorkerApi["session"]>>;
type Handles = Readonly<{
  control: ControlDb;
  clock: Readonly<WorkerApi["clock"]>;
  session: WorkerApi["session"];
  until: WorkerApi["until"];
  groupId: string;
}>;

function startApi() {
  return startWorkerApi({
    machines: fakeMachines,
    workerLeaseMs: 3_600_000,
    deviceConnectTimeoutMs: 60_000,
  });
}

async function lockedPhone(api: Handles) {
  const session = await api.session();
  await registerDevice(session, "quota-phone");
  await holdUploadLock(session, CHAT);
  return session;
}

/** Gives the Space's entitlement `monthly` messages a period, as a store event or an upgrade does. */
function setQuota(api: Handles, monthly: number) {
  return api.control.withWriteRetry(
    () =>
      api.control.run(
        sql`UPDATE entitlements SET monthly_messages = ${monthly} WHERE group_id = ${api.groupId}`,
      ),
    signal,
  );
}

async function ask(
  session: Session,
  path: string,
  body?: r<Record<string, unknown>>,
) {
  const response = await session(path, body);
  return {
    status: response.status,
    retryAfter: response.headers.get("retry-after"),
    body: (await response.json()) as unknown,
  };
}

async function postWindow(session: Session, sequence: number) {
  const { chatKey, ...descriptor } = windowDescriptor(
    syntheticEvents(3, sequence),
    sequence,
  );
  return ask(session, `/v2/chats/${chatKey}/windows`, descriptor);
}

function refusalOf(
  answer: r<{ status: number; retryAfter: string | null; body: unknown }>,
) {
  const body = parseResponse(QuotaExhausted, answer.body);
  if (body instanceof type.errors || body.kind === "unsupported")
    throw new Error(`Not a quota refusal (${answer.status})`);
  return { status: answer.status, retryAfter: answer.retryAfter, body };
}

/** What the owner's device reads of the change feed from the start. */
async function feedKinds(session: Session) {
  const answer = await ask(session, "/v2/changes?after=0");
  const page = parseResponse(ChangesResult, answer.body);
  if (page instanceof type.errors || page.kind !== "changes")
    throw new Error("Not a change page");
  return page.items.filter((item) => item.kind === "group_usage");
}

function jobCount(api: Handles, kind: JobKind) {
  return api.control.db
    .selectFrom("jobs")
    .select("id")
    .where("kind", "=", kind)
    .execute()
    .then((rows) => rows.length);
}

test("a Space with no messages left refuses a window with quota_exhausted until its period ends, an upgrade or a new period accepts again", async () => {
  const api = await startApi();
  try {
    const session = await lockedPhone(api);
    await setQuota(api, 5);
    expect(await postWindow(session, 1)).toMatchObject({
      status: 201,
      body: { kind: "enqueued" },
    });
    // Two messages are left: the next window takes them, since work does not wait for a whole window to fit.
    expect(await feedKinds(session)).toEqual([]);
    expect(await postWindow(session, 4)).toMatchObject({
      status: 201,
      body: { kind: "enqueued" },
    });
    // The window that took the last of them told the Space's members (the feed says what, not how much).
    expect(await feedKinds(session)).toEqual([
      { kind: "group_usage", groupId: api.groupId },
    ]);

    // Nothing is left: 429, the period's end as a date and as Retry-After, and no job.
    const refused = refusalOf(await postWindow(session, 7));
    expect(refused).toEqual({
      status: 429,
      retryAfter: String(Math.ceil((PERIOD_END - api.clock.now()) / 1000)),
      body: {
        kind: "quota_exhausted",
        resetsAt: new Date(PERIOD_END).toISOString(),
      },
    });
    expect(await jobCount(api, "window")).toBe(2);
    // The refusal is logged at the boundary, by what the route answered.
    expect(
      api.lines
        .map((line) => JSON.parse(line) as Record<string, unknown>)
        .some(
          (line) =>
            line.event === "window.enqueue" && line.state === "quota_exhausted",
        ),
    ).toBe(true);

    // Personal to Team: the quota is a thousand, and the same window is accepted at once.
    await setQuota(api, 1_000);
    expect(await postWindow(session, 7)).toMatchObject({
      status: 201,
      body: { kind: "enqueued" },
    });
    expect(await jobCount(api, "window")).toBe(3);

    // A new period: February starts a new count, so a Space with 5 and nothing left in January has all 5 again.
    await setQuota(api, 5);
    expect(refusalOf(await postWindow(session, 10)).body.resetsAt).toBe(
      new Date(PERIOD_END).toISOString(),
    );
    api.clock.advance(31 * DAY_MS);
    await holdUploadLock(session, CHAT);
    expect(await postWindow(session, 10)).toMatchObject({
      status: 201,
      body: { kind: "enqueued" },
    });
    expect(await jobCount(api, "window")).toBe(4);
  } finally {
    await api.cleanup();
  }
}, 30_000);

test("a history run takes the gift and its share of the quota, and the next run waits while the Space has the rest for live work", async () => {
  const api = await startApi();
  try {
    const session = await lockedPhone(api);
    await setQuota(api, 5);
    await api.control.run(
      sql`INSERT INTO space_gifts (group_id, total, credited_at) VALUES (${api.groupId}, 8, 1)`,
    );
    const first = deviceWindows(3, 10, 1);
    const started = await startRun(session, first, {
      discovered: 30,
      fetched: 30,
    });
    expect(started).toMatchObject({ status: 201, result: { kind: "created" } });
    // The 30 messages of the run reserve the gift of 8 and history's share of the quota of 5, which is 2 (BP-04).
    expect(
      await api.control.db
        .selectFrom("usage_reservations")
        .select(["kind", "gift_messages", "quota_messages"])
        .execute(),
    ).toEqual([{ kind: "run", gift_messages: 8, quota_messages: 2 }]);
    const [window] = deviceWindows(1, 3, 100);
    const { chatKey, ...descriptor } = window!.descriptor;
    const second = await ask(session, `/v2/chats/${chatKey}/history-runs`, {
      windows: [descriptor],
      discovered: 3,
      fetched: 3,
    });
    // The Space still has 3 of its quota: another run waits, as a pause, not as a Space without messages.
    expect(second).toMatchObject({
      status: 409,
      body: { kind: "history_paused", reason: "auto" },
    });
    expect(await jobCount(api, "history")).toBe(1);
    // The rest is live work's.
    expect(await postWindow(session, 1)).toMatchObject({
      status: 201,
      body: { kind: "enqueued" },
    });
  } finally {
    await api.cleanup();
  }
}, 30_000);

test("an edit of a message is recorded but its re-extraction waits when the Space has no messages left, and a delete is free", async () => {
  const api = await startApi();
  try {
    const session = await lockedPhone(api);
    await setQuota(api, 3);
    expect(await postWindow(session, 1)).toMatchObject({
      status: 201,
      body: { kind: "enqueued" },
    });
    const edit = {
      sourceMessageId: "message-1",
      kind: "edit",
      revision: "r-2",
      revisionOrder: 1,
      digest: "b".repeat(64),
      window: { fromSeq: 1, throughSeq: 3, messageCount: 3 },
    };
    expect(
      refusalOf(await ask(session, `/v2/chats/${CHAT}/source-changes`, edit)),
    ).toMatchObject({
      status: 429,
      body: { kind: "quota_exhausted" },
    });
    // The edit's invalidations applied; only the paid re-extraction waits, and the device asks again.
    expect(await jobCount(api, "source_change")).toBe(0);
    const invalidated = await jobCount(api, "apply_outbox");
    expect(invalidated).toBe(1);
    expect(
      await ask(session, `/v2/chats/${CHAT}/source-changes`, {
        sourceMessageId: "message-2",
        kind: "delete_message",
        revision: "original",
        digest: "a".repeat(64),
      }),
    ).toMatchObject({ status: 201, body: { kind: "enqueued" } });
    // The delete runs in the API, and its own outbox work is counted before the replay.
    await api.until(async () =>
      (
        await api.control.db
          .selectFrom("jobs")
          .select("state")
          .where("kind", "=", "source_delete")
          .execute()
      ).every((job) => job.state === "succeeded"),
    );
    // An upgrade, and the replay enqueues the re-extraction without invalidating again.
    await setQuota(api, 1_000);
    const deletes = await jobCount(api, "apply_outbox");
    expect(
      await ask(session, `/v2/chats/${CHAT}/source-changes`, edit),
    ).toMatchObject({
      status: 201,
      body: { kind: "enqueued" },
    });
    expect(await jobCount(api, "apply_outbox")).toBe(deletes);
    expect(await jobCount(api, "source_change")).toBe(1);
  } finally {
    await api.cleanup();
  }
}, 30_000);

test("a store period that ended while its renewal is late refuses with the period's end, and Retry-After never says less than five minutes", async () => {
  const api = await startApi();
  try {
    const session = await lockedPhone(api);
    // The entitlement's store period ended a second into the harness's clock; the renewal has not come.
    await api.control.run(
      sql`UPDATE entitlements SET monthly_messages = 3, period_start = 0, period_end = 1000
        WHERE group_id = ${api.groupId}`,
    );
    expect(await postWindow(session, 1)).toMatchObject({
      status: 201,
      body: { kind: "enqueued" },
    });
    expect(refusalOf(await postWindow(session, 4))).toEqual({
      status: 429,
      retryAfter: "300",
      body: { kind: "quota_exhausted", resetsAt: new Date(1000).toISOString() },
    });
    // The renewal arrives: the entitlement carries the new period, and the Space works again.
    await api.control.run(
      sql`UPDATE entitlements SET period_start = 1000, period_end = ${PERIOD_END}
        WHERE group_id = ${api.groupId}`,
    );
    expect(await postWindow(session, 4)).toMatchObject({
      status: 201,
      body: { kind: "enqueued" },
    });
  } finally {
    await api.cleanup();
  }
}, 30_000);
