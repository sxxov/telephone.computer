import { RequestSourceChangeResult } from "@common/contracts/http/source-changes";
import { parseResponse } from "@common/contracts/parse-response";
import {
  WINDOW_DIGEST_DOMAIN,
  type SourceMessageEvent,
} from "@common/contracts/ws/job-stream";
import type { ExtractWindowInput } from "@server/common/memory/extract";
import { digest } from "@server/common/platform/digest";
import { createLogger } from "@server/common/platform/logger";
import { type } from "arktype";
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtractAnswer } from "../../support/llm-server";
import { localMachines, startWorkerApi } from "../../support/worker-api";
import {
  SYNTHETIC_CHAT,
  chatKeyOf,
  syntheticEvents,
} from "../../support/worker-device";
import {
  bootedMachine,
  connectToJob,
  enqueueWindowJob,
  exitCode,
  jobRow,
  lockedDevice,
  streamWindow,
  type WorkerHandles,
} from "../../support/worker-job";

const WORKER = fileURLToPath(
  new URL(
    "../../../packages/server/ingest-worker/src/main.ts",
    import.meta.url,
  ),
);
const CHAT = chatKeyOf(SYNTHETIC_CHAT);
type Session = Awaited<ReturnType<typeof lockedDevice>>;
type Window = {
  chatKey: string;
  fromSeq: number;
  throughSeq: number;
  messageCount: number;
  digest: string;
};
type Row = Record<string, string | number | null>;

/** Messages from `fromSeq`, a minute apart; every 50th states a dated fact, the rest is chatter. */
function chatEvents(fromSeq: number, count: number): SourceMessageEvent[] {
  return syntheticEvents(count, fromSeq).map((event) => ({
    ...event,
    sourceTimestamp: new Date(
      Date.UTC(2026, 9, 1) + event.sequence * 60_000,
    ).toISOString(),
    text:
      event.sequence % 50 === 0
        ? `Fact ${event.sequence}: the meetup is on 2026-11-${String((event.sequence / 50) % 28 || 28).padStart(2, "0")}.`
        : "ok haha",
  }));
}

/** The window the device streams: its events' range, count and digest. */
function windowOf(events: readonly r<SourceMessageEvent>[]): Window {
  return {
    chatKey: CHAT,
    fromSeq: events[0]!.sequence,
    throughSeq: events.at(-1)!.sequence,
    messageCount: events.length,
    digest: digest(WINDOW_DIGEST_DOMAIN, events),
  };
}

/** A prior memory's text, out of the quoted element the input renders it as (P3-04). */
function priorText(memory: string): string {
  return />([^<>]*)<\/memory>$/.exec(memory)?.[1] ?? "";
}

/**
 * A fake model that remembers each fact once, spoken by its sender: a fact
 * it already has as a prior memory word for word is skipped, and a changed
 * fact supersedes the prior memory of the same fact.
 */
function rememberFacts(input: r<ExtractWindowInput>) {
  const prior = input.memories.map((memory) => ({
    id: memory.id,
    text: priorText(memory.memory),
  }));
  const memories = input.messages.flatMap((message) => {
    const fact = /^Fact (\d+):/.exec(message.text);
    if (fact === null) return [];
    const content = `Remembered: ${message.text}`;
    if (prior.some((memory) => memory.text === content)) return [];
    return [
      {
        content,
        sourceRefIds: [message.id],
        speakerRef: message.sender,
        subjectRef: null,
        supersedesIds: prior
          .filter((memory) => memory.text.startsWith(`Remembered: ${fact[0]}`))
          .map((memory) => memory.id),
        calendar: [],
      },
    ];
  });
  return { memories };
}

/** Streams the window to its job and reads the worker's frames up to `done` or an error. */
async function streamJob(
  api: WorkerHandles,
  session: Session,
  jobId: string,
  events: readonly r<SourceMessageEvent>[],
) {
  const machine = await bootedMachine(api, jobId);
  const socket = await connectToJob(api, session, jobId, machine.port);
  await streamWindow(socket, windowOf(events), events);
  for (;;) {
    const frame = await socket.next();
    if (frame.kind === "progress") continue;
    return { frame, exit: await exitCode(api, machine.machineId) };
  }
}

/** Enqueues a live window and streams it; the worker commits it and exits 0. */
async function liveWindow(
  api: WorkerHandles,
  session: Session,
  events: readonly r<SourceMessageEvent>[],
) {
  const jobId = await enqueueWindowJob(api, windowOf(events));
  const ended = await streamJob(api, session, jobId, events);
  expect(ended).toEqual({
    frame: { kind: "done", summary: { processedCount: events.length } },
    exit: 0,
  });
  return jobId;
}

/** `POST /v2/chats/{chatKey}/source-changes` as the device holding the upload lock. */
async function requestChange(
  session: Session,
  body: r<Record<string, unknown>>,
) {
  const response = await session(`/v2/chats/${CHAT}/source-changes`, body);
  const result = parseResponse(
    RequestSourceChangeResult,
    await response.json(),
  );
  if (result instanceof type.errors || result.kind !== "enqueued")
    throw new Error(`Source change not enqueued: ${JSON.stringify(result)}`);
  expect(response.status).toBe(201);
  return result.jobId;
}

/** Deletes a message and waits for its `source_delete` job to finish. */
async function deleteMessage(
  api: WorkerHandles,
  session: Session,
  sequence: number,
) {
  const event: SourceMessageEvent = {
    kind: "delete_message",
    sequence: 10_000 + sequence,
    eventId: `delete-${sequence}`,
    observedAt: null,
    source: { chat: SYNTHETIC_CHAT, messageId: `message-${sequence}` },
  };
  const jobId = await requestChange(session, {
    sourceMessageId: `message-${sequence}`,
    kind: "delete_message",
    revision: "original",
    digest: digest(WINDOW_DIGEST_DOMAIN, [event]),
  });
  await api.until(async () => (await jobRow(api, jobId)).state === "succeeded");
}

function openTenant(root: string, tenantId: string) {
  return new Database(join(root, `${tenantId}.db`), { readonly: true });
}

/** The tenant's memories with the message each cites, and whether each is still active. */
function memoryRows(tenant: r<Database>): Row[] {
  return tenant
    .query(
      `SELECT memory.id, memory.content, source.source_message_id AS messageId,
         source.revision, (active.memory_id IS NOT NULL) AS active
       FROM memories AS memory
       JOIN memory_citations AS citation ON citation.memory_id = memory.id
       JOIN source_messages AS source ON source.id = citation.source_ref_id
       LEFT JOIN memory_active AS active ON active.memory_id = memory.id
       ORDER BY memory.rowid`,
    )
    .all() as Row[];
}

function tableRows(tenant: r<Database>, sql: string): unknown[] {
  return tenant.query(sql).all();
}

/** Waits until apply_outbox has applied the memory's outbox row to the caches (target §5.5). */
async function outboxApplied(api: WorkerHandles, memoryId: string) {
  await api.until(async () =>
    (
      await api.control.db
        .selectFrom("invalidated_memories")
        .select("memory_id")
        .execute()
    ).some((row) => row.memory_id === memoryId),
  );
}

test("an edit regenerates only its window's memories and a delete changes no other memory, both through the outbox", async () => {
  const api = await startWorkerApi({
    machines: localMachines(WORKER),
    workerLeaseMs: 60_000,
    deviceConnectTimeoutMs: 20_000,
  });
  try {
    api.llm.answer(rememberFacts);
    const session = await lockedDevice(api, "phone-source-changes");
    for (let fromSeq = 1; fromSeq <= 500; fromSeq += 100)
      await liveWindow(api, session, chatEvents(fromSeq, 100));
    const tenant = openTenant(api.tenantsRoot, api.tenantId);
    try {
      const before = memoryRows(tenant);
      expect(before).toHaveLength(10);
      const old250 = before.find((row) => row.messageId === "message-250")!;

      // The device edits message 250 and streams its window (201–300) with the edit event.
      const started = performance.now();
      const editedText = "Fact 250: the meetup moved to 2026-11-20.";
      const edit: SourceMessageEvent = {
        kind: "edit",
        sequence: 501,
        eventId: "event-501",
        observedAt: null,
        source: {
          chat: SYNTHETIC_CHAT,
          messageId: "message-250",
          partId: "0",
          revisionId: "rev-1",
        },
        text: editedText,
      };
      const events = [...chatEvents(201, 100), edit];
      const window = windowOf(events);
      const editJob = await requestChange(session, {
        sourceMessageId: "message-250",
        kind: "edit",
        revision: "rev-1",
        revisionOrder: 1,
        digest: window.digest,
        window: {
          fromSeq: window.fromSeq,
          throughSeq: window.throughSeq,
          messageCount: window.messageCount,
        },
      });
      expect(await streamJob(api, session, editJob, events)).toEqual({
        frame: { kind: "done", summary: { processedCount: 101 } },
        exit: 0,
      });
      const editMs = performance.now() - started;
      expect((await jobRow(api, editJob)).state).toBe("succeeded");
      // The edit job re-extracted window 201–300 only, with the edited text.
      const extraction = api.llm.calls.flatMap((call) =>
        call.task === "extract_window" ? [call.input] : [],
      );
      expect(extraction).toHaveLength(6);
      const texts = extraction.at(-1)!.messages.map((message) => message.text);
      expect(texts).toHaveLength(100);
      expect(texts).toContain(editedText);
      expect(texts.filter((text) => text.startsWith("Fact"))).toEqual([
        editedText,
        "Fact 300: the meetup is on 2026-11-06.",
      ]);

      const after = memoryRows(tenant);
      expect(after).toHaveLength(11);
      const added = after.at(-1)!;
      expect(added).toMatchObject({
        content: `Remembered: ${editedText}`,
        messageId: "message-250",
        revision: "rev-1",
        active: 1,
      });
      // Every memory but the edited message's is as it was, and still active.
      expect(after.slice(0, 10)).toEqual(
        before.map((row): Row =>
          row.id === old250.id ? { ...row, active: 0 } : row,
        ),
      );
      expect(
        tableRows(
          tenant,
          "SELECT memory_id, reason FROM memory_invalidations ORDER BY rowid",
        ),
      ).toEqual([{ memory_id: old250.id, reason: "source_edited" }]);
      // The report invalidated the old memory before extraction (M11), so the
      // model never saw it and the new memory supersedes nothing.
      expect(
        tableRows(
          tenant,
          "SELECT old_memory_id, new_memory_id FROM memory_supersessions",
        ),
      ).toEqual([]);
      expect(
        tableRows(
          tenant,
          "SELECT revision, status FROM source_messages WHERE source_message_id = 'message-250' ORDER BY rowid",
        ),
      ).toEqual([
        { revision: "original", status: "edited" },
        { revision: "rev-1", status: "present" },
      ]);
      await outboxApplied(api, String(old250.id));
      // An edit's window never moves the processing watermark.
      expect(
        await api.control.db
          .selectFrom("chat_progress")
          .select("processed_through_seq")
          .execute(),
      ).toEqual([{ processed_through_seq: 500 }]);

      // The device deletes message 450: its memory alone is invalidated, nothing is regenerated.
      const old450 = after.find((row) => row.messageId === "message-450")!;
      await deleteMessage(api, session, 450);
      const deleted = memoryRows(tenant);
      expect(deleted).toEqual(
        after.map((row): Row =>
          row.id === old450.id ? { ...row, active: 0 } : row,
        ),
      );
      expect(
        tableRows(
          tenant,
          "SELECT memory_id, reason FROM memory_invalidations ORDER BY rowid",
        ),
      ).toEqual([
        { memory_id: old250.id, reason: "source_edited" },
        { memory_id: old450.id, reason: "source_deleted" },
      ]);
      await outboxApplied(api, String(old450.id));
      expect(tableRows(tenant, "SELECT id FROM outbox")).toEqual([]);
      expect(
        api.llm.calls.filter((call) => call.task === "extract_window"),
      ).toHaveLength(6);
      createLogger({ service: "test", strict: true }).info(
        "source.edit_measured",
        { count: 101, durationMs: Math.round(editMs) },
      );
    } finally {
      tenant.close();
    }
  } finally {
    await api.cleanup();
  }
}, 120_000);

test("a delete between a window's extraction and its commit fails the commit, and the retry leaves the message out", async () => {
  const api = await startWorkerApi({
    machines: localMachines(WORKER),
    workerLeaseMs: 60_000,
    deviceConnectTimeoutMs: 20_000,
  });
  try {
    const session = await lockedDevice(api, "phone-source-race");
    const deletes: number[] = [];
    // The delete lands while the window's extraction call is open.
    const answer: ExtractAnswer = async (input) => {
      if (
        deletes.length === 0 &&
        input.messages.some((message) => message.text.startsWith("Fact 650"))
      ) {
        deletes.push(650);
        await deleteMessage(api, session, 650);
      }
      return rememberFacts(input);
    };
    api.llm.answer(answer);
    const events = chatEvents(601, 100);
    const first = await enqueueWindowJob(api, windowOf(events));
    expect(await streamJob(api, session, first, events)).toEqual({
      frame: { kind: "error", code: "source_changed" },
      exit: 1,
    });
    expect(await jobRow(api, first)).toMatchObject({
      state: "failed_final",
      error_code: "source_changed",
    });
    const tenant = openTenant(api.tenantsRoot, api.tenantId);
    try {
      // Nothing of the window was written, and the message has its tombstone.
      expect(memoryRows(tenant)).toEqual([]);
      expect(
        tableRows(
          tenant,
          "SELECT source_message_id, revision, status, sent_at FROM source_messages",
        ),
      ).toEqual([
        {
          source_message_id: "message-650",
          revision: "original",
          status: "deleted",
          sent_at: "",
        },
      ]);
      // The device enqueues the window as it is now, without the deleted message.
      const retry = events.filter(
        (event) =>
          event.kind !== "message" || event.source.messageId !== "message-650",
      );
      await liveWindow(api, session, retry);
      const input = api.llm.calls
        .flatMap((call) => (call.task === "extract_window" ? [call.input] : []))
        .at(-1)!;
      expect(input.messages).toHaveLength(99);
      expect(
        input.messages.some((message) => message.text.startsWith("Fact 650")),
      ).toBe(false);
      expect(memoryRows(tenant)).toMatchObject([
        { messageId: "message-700", active: 1 },
      ]);
      expect(deletes).toEqual([650]);
    } finally {
      tenant.close();
    }
  } finally {
    await api.cleanup();
  }
}, 120_000);
