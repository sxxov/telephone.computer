import { LlmBudgetReached } from "@common/contracts/http/errors";
import { parseResponse } from "@common/contracts/parse-response";
import { LLM_LIMIT_CACHE_MS, LLM_LIMIT_PROBE_MS } from "@server/api/limits";
import type { ControlDb } from "@server/common/control-db/client";
import { recordSpendLimit } from "@server/common/control-db/queries/llm-spend-limit";
import type { JobKind } from "@server/common/jobs/kinds";
import { targetKey } from "@server/common/suggest/target-key";
import { type } from "arktype";
import { expect, test } from "bun:test";
import { deviceWindows } from "../../support/history-device";
import {
  assignedMachine,
  holdUploadLock,
  workerCall,
} from "../../support/window-streams";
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

// OpenAI's spend limit as the only budget (C141) through the HTTP API: with no refusal on record work is accepted
// however much the ledger holds; once a refusal is on record (a worker's report, or the API's own embedding) the
// routes that would start a paid worker job refuse with a reason and when to ask again; after the probe interval
// they accept again; and a job already accepted, queued or running, is never interrupted.

const CHAT = chatKeyOf(SYNTHETIC_CHAT);
const CAP_MICROS = 1_000_000;
const signal = new AbortController().signal;
type Session = Awaited<ReturnType<WorkerApi["session"]>>;
/** What the helpers use of the harness; the whole harness holds handles that are not readonly. */
type Handles = Readonly<{
  control: ControlDb;
  clock: Readonly<WorkerApi["clock"]>;
  session: WorkerApi["session"];
  tenantId: string;
}>;

function startApi() {
  return startWorkerApi({
    machines: fakeMachines,
    workerLeaseMs: 3_600_000,
    deviceConnectTimeoutMs: 60_000,
  });
}

/** A device holding the chat's upload lock, as the sync service does before it sends a window. */
async function lockedPhone(api: Handles, name: string) {
  const session = await api.session();
  await registerDevice(session, name);
  await holdUploadLock(session, CHAT);
  return session;
}

/** Records `micros` of known usage in the ledger as a committed job would, now. */
async function spend(api: Handles, micros: number, jobId: string) {
  await api.control.withWriteRetry(
    () =>
      api.control.run(
        api.control.db.insertInto("usage_ledger").values({
          job_id: jobId,
          group_id: null,
          tenant_id: api.tenantId,
          task: "extract_window",
          model: "gpt-6-luna",
          input_tokens: 1,
          output_tokens: 1,
          reasoning_tokens: 0,
          cached_tokens: 0,
          cost_micros: micros,
          usage_known: 1,
          reserved_cost_micros: 0,
          attempt: 1,
          created_at: api.clock.now(),
        }),
      ),
    signal,
  );
}

/** Moves the clock on and takes the device's upload lock again, which would lapse. */
async function passTime(api: Handles, session: Session, ms: number) {
  api.clock.advance(ms);
  await holdUploadLock(session, CHAT);
}

/**
 * OpenAI refused a call for its spend limit: the refusal is on record, as a worker's report writes it, and a
 * replica's remembered reading then goes stale. Returns when the refusal was recorded.
 */
async function holdLimit(api: Handles) {
  const refusedAt = api.clock.now();
  await api.control.withWriteRetry(
    () => api.control.run(recordSpendLimit(api.control, refusedAt)),
    signal,
  );
  api.clock.advance(LLM_LIMIT_CACHE_MS);
  return refusedAt;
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

function windowAt(sequence: number) {
  return windowDescriptor(syntheticEvents(3, sequence), sequence);
}

async function postWindow(session: Session, sequence: number) {
  const { chatKey, ...descriptor } = windowAt(sequence);
  return ask(session, `/v2/chats/${chatKey}/windows`, descriptor);
}

function jobKinds(api: Handles, kind: JobKind) {
  return api.control.db
    .selectFrom("jobs")
    .select(["id", "state"])
    .where("kind", "=", kind)
    .orderBy("created_at")
    .orderBy("id")
    .execute();
}

function refusalOf(
  answer: r<{ status: number; retryAfter: string | null; body: unknown }>,
) {
  const body = parseResponse(LlmBudgetReached, answer.body);
  if (body instanceof type.errors || body.kind === "unsupported")
    throw new Error(`Not a budget refusal (${answer.status})`);
  return { status: answer.status, retryAfter: answer.retryAfter, body };
}

/** What a route answers once the refusal at `refusedAt` was noticed: when to ask again is the hold's end. */
function refused(refusedAt: number) {
  return {
    status: 503,
    retryAfter: String((LLM_LIMIT_PROBE_MS - LLM_LIMIT_CACHE_MS) / 1000),
    body: {
      kind: "llm_budget_reached" as const,
      resetsAt: new Date(refusedAt + LLM_LIMIT_PROBE_MS).toISOString(),
    },
  };
}

test("with no refusal on record, work is accepted however much the ledger holds", async () => {
  const api = await startApi();
  try {
    const session = await lockedPhone(api, "budget-unset");
    // What the ledger holds has no say: OpenAI's own limit is the only budget (C141).
    await spend(api, 1_000 * CAP_MICROS, "spent-earlier");
    await passTime(api, session, 60_000);
    expect(await postWindow(session, 1)).toMatchObject({
      status: 201,
      body: { kind: "enqueued" },
    });
    expect(
      api.lines.filter((line) => line.includes("llm.spend_limit")),
    ).toEqual([]);
  } finally {
    await api.cleanup();
  }
}, 30_000);

test("a refusal on record makes a paid job refused with the reason, and after the probe interval work is accepted again", async () => {
  const api = await startApi();
  try {
    const session = await lockedPhone(api, "budget-phone");
    expect(await postWindow(session, 1)).toMatchObject({
      status: 201,
      body: { kind: "enqueued" },
    });
    const REFUSED = refused(await holdLimit(api));

    // Every route that would start a paid worker job refuses, and none of them accepts anything.
    expect(refusalOf(await postWindow(session, 4))).toEqual(REFUSED);
    const [run] = deviceWindows(1, 3, 10);
    const { chatKey, ...window } = run!.descriptor;
    expect(
      refusalOf(
        await ask(session, `/v2/chats/${chatKey}/history-runs`, {
          windows: [window],
          discovered: 3,
          fetched: 3,
        }),
      ),
    ).toEqual(REFUSED);
    expect(await jobKinds(api, "window")).toHaveLength(1);
    expect(await jobKinds(api, "history")).toEqual([]);

    // A delete is free work, and the probe interval ends the hold: work is accepted again.
    expect(
      await ask(session, `/v2/chats/${CHAT}/source-changes`, {
        sourceMessageId: "message-1",
        kind: "delete_message",
        revision: "original",
        digest: "a".repeat(64),
      }),
    ).toMatchObject({ status: 201, body: { kind: "enqueued" } });
    await passTime(api, session, LLM_LIMIT_PROBE_MS);
    expect(await postWindow(session, 4)).toMatchObject({
      status: 201,
      body: { kind: "enqueued" },
    });
  } finally {
    await api.cleanup();
  }
}, 30_000);

test("the suggestion read, the wand and an edit refuse a new paid job while the limit holds, and an edit still invalidates", async () => {
  const api = await startApi();
  try {
    const session = await lockedPhone(api, "budget-wand");
    const target = targetKey({
      network: "whatsapp",
      canonicalChatId: CHAT,
      sourceMessageId: "message-15",
    });
    await api.control.run(
      api.control.db.insertInto("replyable_targets").values({
        target_key: target,
        network: "whatsapp",
        canonical_chat_id: CHAT,
        source_message_id: "message-15",
        sent_at: 1,
        classified_at: 1,
      }),
    );
    const REFUSED = refused(await holdLimit(api));

    expect(
      refusalOf(
        await ask(
          session,
          `/v2/groups/${api.groupId}/suggestions/${target}?chatKey=${CHAT}`,
        ),
      ),
    ).toEqual(REFUSED);
    expect(
      refusalOf(
        await ask(session, "/v2/suggestions/refine", {
          groupId: api.groupId,
          chatKey: CHAT,
          targetKey: target,
          draftRevision: 1,
        }),
      ),
    ).toEqual(REFUSED);
    // The edit is recorded (its memories are invalidated at once, free of the limit); only its paid
    // re-extraction waits, and the device asks again.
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
    ).toEqual(REFUSED);
    expect(await jobKinds(api, "source_change")).toEqual([]);
    expect(await jobKinds(api, "apply_outbox")).toHaveLength(1);
    expect(await jobKinds(api, "refine")).toEqual([]);
    expect(await jobKinds(api, "suggest")).toEqual([]);

    // A replay after the hold enqueues the edit's job, without invalidating again.
    await passTime(api, session, LLM_LIMIT_PROBE_MS);
    expect(
      await ask(session, `/v2/chats/${CHAT}/source-changes`, edit),
    ).toMatchObject({ status: 201, body: { kind: "enqueued" } });
    expect(await jobKinds(api, "apply_outbox")).toHaveLength(1);
  } finally {
    await api.cleanup();
  }
}, 30_000);

test("a job already accepted, running or queued, is not interrupted when the limit is reached", async () => {
  const api = await startApi();
  try {
    const session = await lockedPhone(api, "budget-running");
    for (const sequence of [1, 4])
      expect(await postWindow(session, sequence)).toMatchObject({
        status: 201,
        body: { kind: "enqueued" },
      });
    const [first, second] = await jobKinds(api, "window");
    const call = workerCall(
      api,
      first!.id,
      await assignedMachine(api, first!.id),
    );
    expect((await call("claim", {})).status).toBe(200);

    const REFUSED = refused(await holdLimit(api));
    expect(refusalOf(await postWindow(session, 7))).toEqual(REFUSED);

    // The running job keeps its lease, and the queued one is neither cancelled nor failed: it waits for its
    // machine as before.
    expect(await call("heartbeat", { leaseGeneration: 1 })).toEqual({
      status: 200,
      body: { kind: "ok" },
    });
    expect(await jobKinds(api, "window")).toEqual([
      { id: first!.id, state: "leased" },
      { id: second!.id, state: "queued" },
    ]);
  } finally {
    await api.cleanup();
  }
}, 30_000);
