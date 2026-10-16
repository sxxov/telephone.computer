import { MemoriesBySourcesResult } from "@common/contracts/http/memory-actions";
import { MemorySearchResult } from "@common/contracts/http/memory-search";
import {
  RememberMessageResult,
  RememberRequestResult,
} from "@common/contracts/http/memory-remember";
import { EnqueueWindowResult } from "@common/contracts/http/windows";
import { parseResponse } from "@common/contracts/parse-response";
import type { SourceMessageEvent } from "@common/contracts/ws/job-stream";
import { type, type Type } from "arktype";
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { createAuthRequest } from "../../support/auth-harness-process";
import type { ExtractAnswer } from "../../support/llm-server";
import { localMachines, startWorkerApi } from "../../support/worker-api";
import {
  SYNTHETIC_CHAT,
  chatKeyOf,
  syntheticEvents,
  windowDescriptor,
} from "../../support/worker-device";
import {
  bootedMachine,
  connectToJob,
  exitCode,
  lockedDevice,
  streamWindow,
  type WorkerHandles,
} from "../../support/worker-job";

// Remember this end to end (P3-18): the request, the device's window with its hint, a worker with a fake
// model, and the memory that cites the message, found again by memory search and by source.
const WORKER = fileURLToPath(
  new URL(
    "../../../packages/server/ingest-worker/src/main.ts",
    import.meta.url,
  ),
);
const CHAT = chatKeyOf(SYNTHETIC_CHAT);

const TEXTS = new Map([
  [10, "good morning everyone"],
  [11, "see you at the kopitiam later"],
  [12, "Siti is allergic to prawns, so no seafood for her"],
  [20, "ok"],
  [21, "haha true"],
  [22, "thanks lah"],
]);

function chatEvents(from: number, count: number): SourceMessageEvent[] {
  return syntheticEvents(count, from).map((event, index) => ({
    ...event,
    sourceTimestamp: new Date(Date.UTC(2026, 9, 12, 1, index)).toISOString(),
    text: TEXTS.get(event.sequence)!,
  }));
}

/**
 * A fake model that keeps to the hint: with none it finds nothing; with one it returns a memory citing
 * the remembered message, unless that message is thanks.
 */
const answer: ExtractAnswer = (input) => {
  const message = input.messages.find((item) => item.id === input.remember);
  if (message === undefined || message.text.startsWith("thanks"))
    return { memories: [] };
  return {
    memories: [
      {
        content: `Remembered: ${message.text}`,
        sourceRefIds: [message.id],
        speakerRef: message.sender,
        subjectRef: null,
        supersedesIds: [],
        calendar: [],
      },
    ],
  };
};

type Api = Awaited<ReturnType<typeof startWorkerApi>>;
type Session = ReturnType<typeof createAuthRequest>;

async function call<S extends Type>(
  session: Session,
  schema: S,
  path: string,
  body?: r<Record<string, unknown>>,
) {
  const response = await session(path, body);
  const parsed = parseResponse(schema, await response.json()) as unknown;
  if (parsed instanceof type.errors) throw new Error(`Invalid ${path} answer`);
  return parsed as S["infer"];
}

/**
 * The device's part: asks to remember `messageId`, enqueues the window of `events` with the request, streams
 * it to the worker and waits for the worker to finish. Returns the request's id and the frames it saw.
 */
async function rememberOnDevice(
  api: WorkerHandles,
  session: Session,
  messageId: string,
  events: readonly SourceMessageEvent[],
) {
  const asked = await call(
    session,
    RememberMessageResult,
    "/v2/memories/remember",
    {
      chatKey: CHAT,
      sourceMessageId: messageId,
    },
  );
  if (asked.kind !== "requested") throw new Error(asked.kind);
  const { chatKey: _, ...window } = windowDescriptor(
    events,
    events[0]!.sequence,
  );
  const enqueued = await call(
    session,
    EnqueueWindowResult,
    `/v2/chats/${CHAT}/windows`,
    { ...window, rememberRequestId: asked.requestId },
  );
  if (enqueued.kind !== "enqueued") throw new Error(enqueued.kind);
  const machine = await bootedMachine(api, enqueued.jobId);
  const socket = await connectToJob(api, session, enqueued.jobId, machine.port);
  await streamWindow(socket, { chatKey: CHAT, ...window }, events);
  const steps: string[] = [];
  for (;;) {
    const frame = await socket.next();
    if (frame.kind !== "progress") {
      expect(frame).toEqual({
        kind: "done",
        summary: { processedCount: events.length },
      });
      break;
    }
    steps.push(frame.step);
  }
  expect(await exitCode(api, machine.machineId)).toBe(0);
  return { requestId: asked.requestId, jobId: enqueued.jobId, steps };
}

test("a remembered message ends in a memory citing it that search and the message's memories find; a message with nothing to remember ends without one", async () => {
  const api = await startWorkerApi({
    machines: localMachines(WORKER),
    workerLeaseMs: 60_000,
    deviceConnectTimeoutMs: 20_000,
  });
  try {
    api.llm.answer(answer);
    const session = await lockedDevice(api, "phone-remember");
    const remembered = await rememberOnDevice(
      api,
      session,
      "message-12",
      chatEvents(10, 3),
    );
    // Only extraction ran: no upload check, replyability or suggestions.
    expect(remembered.steps).toEqual([
      "validate",
      "extract",
      "embed",
      "commit",
    ]);
    const read = await call(
      session,
      RememberRequestResult,
      `/v2/memories/remember/${remembered.requestId}`,
    );
    if (read.kind !== "request" || read.memoryId === undefined)
      throw new Error(JSON.stringify(read));
    expect(read).toMatchObject({
      status: "done",
      chatKey: CHAT,
      sourceMessageId: "message-12",
    });
    const job = await api.control.db
      .selectFrom("jobs")
      .select(["state", "result_summary", "priority"])
      .where("id", "=", remembered.jobId)
      .executeTakeFirstOrThrow();
    expect(job).toMatchObject({ state: "succeeded", priority: 0 });
    expect(JSON.parse(job.result_summary)).toMatchObject({ committedCount: 1 });

    // The model saw the hint on the remembered message, and every message of the window.
    const extractions = api.llm.calls.flatMap((item) =>
      item.task === "extract_window" ? [item.input] : [],
    );
    expect(extractions).toHaveLength(1);
    expect(extractions[0]!.remember).toBe("s3");
    expect(extractions[0]!.messages).toHaveLength(3);

    // The memory cites the message, and only the cited message was stored as a source: the window's
    // other messages wait for their own live window.
    const tenant = new Database(join(api.tenantsRoot, `${api.tenantId}.db`), {
      readonly: true,
    });
    try {
      expect(
        tenant
          .query(
            `SELECT memory.id AS id, memory.content AS content, source.source_message_id AS message
             FROM memory_citations AS citation
             JOIN memories AS memory ON memory.id = citation.memory_id
             JOIN source_messages AS source ON source.id = citation.source_ref_id`,
          )
          .all(),
      ).toEqual([
        {
          id: read.memoryId,
          content: `Remembered: ${TEXTS.get(12)!}`,
          message: "message-12",
        },
      ]);
      expect(
        tenant
          .query("SELECT source_message_id AS id FROM source_messages")
          .all(),
      ).toEqual([{ id: "message-12" }]);
    } finally {
      tenant.close();
    }
    // The watermark and replyability belong to live windows: a remember window moves neither.
    expect(
      await api.control.db.selectFrom("chat_progress").selectAll().execute(),
    ).toEqual([]);
    expect(
      await api.control.db
        .selectFrom("replyable_targets")
        .selectAll()
        .execute(),
    ).toEqual([]);

    // Recall: the memory is found by text and by the message it cites.
    const found = await call(
      session,
      MemorySearchResult,
      `/v2/memories/search?q=prawns&chatKey=${CHAT}`,
    );
    if (found.kind !== "memories") throw new Error(found.kind);
    expect(found.items.map((item) => item.id)).toEqual([read.memoryId]);
    expect(found.items[0]!.owner).toEqual({ kind: "own" });
    const cited = await call(
      session,
      MemoriesBySourcesResult,
      "/v2/memories/by-sources",
      {
        chatKey: CHAT,
        sourceMessageIds: ["message-12", "message-11"],
      },
    );
    if (cited.kind !== "sources") throw new Error(cited.kind);
    expect(
      cited.items.map((item) => [
        item.sourceMessageId,
        item.count,
        item.memories.map((memory) => memory.id),
      ]),
    ).toEqual([
      ["message-12", 1, [read.memoryId]],
      ["message-11", 0, []],
    ]);

    // Thanks holds nothing worth remembering: the request ends without a memory.
    const nothing = await rememberOnDevice(
      api,
      session,
      "message-22",
      chatEvents(20, 3),
    );
    expect(nothing.steps).toEqual(["validate", "extract", "commit"]);
    expect(
      await call(
        session,
        RememberRequestResult,
        `/v2/memories/remember/${nothing.requestId}`,
      ),
    ).toMatchObject({
      kind: "request",
      status: "nothing_to_remember",
      sourceMessageId: "message-22",
    });
    const request = await api.control.db
      .selectFrom("remember_requests")
      .select(["status", "memory_id"])
      .where("id", "=", nothing.requestId)
      .executeTakeFirstOrThrow();
    expect(request).toEqual({ status: "nothing_to_remember", memory_id: null });
    // Asking again after it finished is a new request, extracted afresh under its own key.
    const again = await call(
      session,
      RememberMessageResult,
      "/v2/memories/remember",
      {
        chatKey: CHAT,
        sourceMessageId: "message-22",
      },
    );
    expect(again.kind).toBe("requested");
  } finally {
    await api.cleanup();
  }
}, 120_000);
