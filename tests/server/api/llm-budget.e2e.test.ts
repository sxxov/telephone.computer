import { LlmBudgetReached } from "@common/contracts/http/errors";
import { parseResponse } from "@common/contracts/parse-response";
import { LLM_BUDGET_CACHE_MS } from "@server/api/limits";
import type { ControlDb } from "@server/common/control-db/client";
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

// The optional monthly LLM budget (C133) through the HTTP API: unset is unlimited; under the cap work is
// accepted; at the cap the routes that would start a paid worker job refuse with a reason; a new month
// accepts again; and a job already accepted, queued or running, is never interrupted.

const CHAT = chatKeyOf(SYNTHETIC_CHAT);
const CAP_MICROS = 1_000_000;
const DAY_MS = 24 * 60 * 60 * 1000;
/** The harness clock starts in January 1970, so the month ends at the start of February. */
const MONTH_END = "1970-02-01T00:00:00.000Z";
const signal = new AbortController().signal;
type Session = Awaited<ReturnType<WorkerApi["session"]>>;
/** What the helpers use of the harness; the whole harness holds handles that are not readonly. */
type Handles = Readonly<{
  control: ControlDb;
  clock: Readonly<WorkerApi["clock"]>;
  session: WorkerApi["session"];
  tenantId: string;
}>;

function startApi(llmBudgetUsd?: string) {
  return startWorkerApi({
    machines: fakeMachines,
    workerLeaseMs: 3_600_000,
    deviceConnectTimeoutMs: 60_000,
    ...(llmBudgetUsd === undefined ? {} : { llmBudgetUsd }),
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

/** Moves the clock on and renews the device's upload lock, which would lapse. */
async function passTime(api: Handles, session: Session, ms: number) {
  api.clock.advance(ms);
  await holdUploadLock(session, CHAT);
}

/** Spends the rest of the month's budget, then lets a replica's remembered reading go stale. */
async function reachCap(
  api: Handles,
  session: Session,
  jobId: string,
  alreadySpent = 0,
) {
  await spend(api, CAP_MICROS - alreadySpent, jobId);
  await passTime(api, session, LLM_BUDGET_CACHE_MS);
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

const REFUSED = {
  status: 503,
  retryAfter: "300",
  body: { kind: "llm_budget_reached" as const, resetsAt: MONTH_END },
};

test("with no budget set, spend is unlimited however much the ledger holds", async () => {
  const api = await startApi();
  try {
    const session = await lockedPhone(api, "budget-unset");
    await spend(api, 1_000 * CAP_MICROS, "spent-earlier");
    await passTime(api, session, LLM_BUDGET_CACHE_MS);
    expect(await postWindow(session, 1)).toMatchObject({
      status: 201,
      body: { kind: "enqueued" },
    });
    expect(
      api.lines.filter((line) => line.includes("llm.budget_reached")),
    ).toEqual([]);
  } finally {
    await api.cleanup();
  }
}, 30_000);

test("under the cap work is accepted, at it a paid job is refused with the reason, and a new month accepts again", async () => {
  const api = await startApi("1");
  try {
    const session = await lockedPhone(api, "budget-phone");
    await spend(api, CAP_MICROS / 2, "spent-1");
    expect(await postWindow(session, 1)).toMatchObject({
      status: 201,
      body: { kind: "enqueued" },
    });
    await reachCap(api, session, "spent-2", CAP_MICROS / 2);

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

    // A delete is free work, and a new month starts the count again.
    expect(
      await ask(session, `/v2/chats/${CHAT}/source-changes`, {
        sourceMessageId: "message-1",
        kind: "delete_message",
        revision: "original",
        digest: "a".repeat(64),
      }),
    ).toMatchObject({ status: 201, body: { kind: "enqueued" } });
    await passTime(api, session, 31 * DAY_MS);
    expect(await postWindow(session, 4)).toMatchObject({
      status: 201,
      body: { kind: "enqueued" },
    });

    // The cap is logged once, however many requests it refused.
    const reached = api.lines
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter((line) => line.event === "llm.budget_reached");
    expect(reached).toEqual([
      expect.objectContaining({
        level: "warn",
        state: "reached",
        costMicros: CAP_MICROS,
      }),
    ]);
  } finally {
    await api.cleanup();
  }
}, 30_000);

test("the suggestion read, the wand and an edit refuse a new paid job at the cap, and an edit still invalidates", async () => {
  const api = await startApi("1");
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
    await reachCap(api, session, "spent-1");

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
    // The edit is recorded (its memories are invalidated at once, free of the budget); only its paid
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

    // A replay after the month's end enqueues the edit's job, without invalidating again.
    await passTime(api, session, 31 * DAY_MS);
    expect(
      await ask(session, `/v2/chats/${CHAT}/source-changes`, edit),
    ).toMatchObject({ status: 201, body: { kind: "enqueued" } });
    expect(await jobKinds(api, "apply_outbox")).toHaveLength(1);
  } finally {
    await api.cleanup();
  }
}, 30_000);

test("a job already accepted, running or queued, is not interrupted when the cap is reached", async () => {
  const api = await startApi("1");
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

    await reachCap(api, session, "spent-1");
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
