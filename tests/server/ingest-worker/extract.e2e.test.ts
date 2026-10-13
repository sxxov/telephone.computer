import type { SourceMessageEvent } from "@common/contracts/ws/job-stream";
import type { ExtractWindowInput } from "@server/common/memory/extract";
import { createLogger } from "@server/common/platform/logger";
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
  windowDescriptor,
} from "../../support/worker-device";
import {
  bootedMachine,
  connectToJob,
  enqueueWindowJob,
  exitCode,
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
const WINDOW = 100;

/**
 * A 500-message chat: every 20th message states a dated fact, two in each
 * hundred are media without text, the rest is chatter. Each message is sent
 * a minute after the one before it.
 */
function chatEvents(fromSeq: number, count: number): SourceMessageEvent[] {
  return syntheticEvents(count, fromSeq).map((event) => {
    const day = String((event.sequence / 20) % 28 || 28).padStart(2, "0");
    const sentAt = new Date(
      Date.UTC(2026, 9, 1) + event.sequence * 60_000,
    ).toISOString();
    if (event.sequence % 50 === 7)
      return {
        ...event,
        sourceTimestamp: sentAt,
        text: "",
        mediaHandle: `media-${event.sequence}`,
      };
    return {
      ...event,
      sourceTimestamp: sentAt,
      text:
        event.sequence % 20 === 0
          ? `Fact ${event.sequence}: the meetup is on 2026-11-${day}.`
          : "ok haha",
    };
  });
}

/**
 * A fake model: one memory per fact message, spoken by its sender and dated
 * from its text; the first also names the other participant as its subject,
 * supersedes the most relevant prior memory and moves its date entry.
 * Windows with facts also get one memory citing a message they never saw,
 * and one that puts the first fact in the other participant's mouth.
 */
const answer: ExtractAnswer = (input: r<ExtractWindowInput>) => {
  const facts = input.messages.filter((message) =>
    message.text.startsWith("Fact"),
  );
  const prior = input.memories[0];
  const other = (sender: string) =>
    input.participants.find((item) => item.id !== sender)!.id;
  const memories: unknown[] = facts.map((message, index) => {
    const date = /2026-11-(\d{2})/.exec(message.text)![1]!;
    const next = String(Number(date) + 1).padStart(2, "0");
    const supersede = index === 0 && prior !== undefined;
    return {
      content: `Remembered: ${message.text}`,
      sourceRefIds: [message.id],
      speakerRef: message.sender,
      subjectRef: index === 0 ? other(message.sender) : null,
      supersedesIds: supersede ? [prior.id] : [],
      calendar: [
        {
          kind: "date",
          previousEntryId: supersede ? (prior.calendar[0]?.id ?? null) : null,
          fromDate: `2026-11-${date}`,
          toDate: `2026-11-${next}`,
        },
      ],
    };
  });
  if (facts.length > 0)
    memories.push(
      {
        content: "Invented.",
        sourceRefIds: ["s9999"],
        speakerRef: facts[0]!.sender,
        subjectRef: null,
        supersedesIds: [],
        calendar: [],
      },
      {
        content: "Misattributed.",
        sourceRefIds: [facts[0]!.id],
        speakerRef: other(facts[0]!.sender),
        subjectRef: null,
        supersedesIds: [],
        calendar: [],
      },
    );
  return { memories };
};

/** Streams one window to its own job and waits for the worker to commit it and exit 0. */
async function extractWindow(
  api: WorkerHandles,
  session: Awaited<ReturnType<typeof lockedDevice>>,
  events: readonly r<SourceMessageEvent>[],
) {
  const window = windowDescriptor(events, events[0]!.sequence);
  const jobId = await enqueueWindowJob(api, window);
  const machine = await bootedMachine(api, jobId);
  const socket = await connectToJob(api, session, jobId, machine.port);
  await streamWindow(socket, window, events);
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
  const job = await api.control.db
    .selectFrom("jobs")
    .select(["state", "result_summary"])
    .where("id", "=", jobId)
    .executeTakeFirstOrThrow();
  return {
    steps,
    state: job.state,
    summary: JSON.parse(job.result_summary) as unknown,
  };
}

test("a 500-message chat yields memories with valid citations, and a window with no memories commits a receipt with none", async () => {
  const api = await startWorkerApi({
    machines: localMachines(WORKER),
    workerLeaseMs: 60_000,
    deviceConnectTimeoutMs: 20_000,
  });
  try {
    api.llm.answer(answer);
    const session = await lockedDevice(api, "phone-extract");
    const started = performance.now();
    for (let fromSeq = 1; fromSeq <= 500; fromSeq += WINDOW) {
      const done = await extractWindow(
        api,
        session,
        chatEvents(fromSeq, WINDOW),
      );
      expect(done).toEqual({
        steps: ["validate", "extract", "replyability", "embed", "commit"],
        state: "succeeded",
        summary: {
          processedCount: WINDOW,
          committedCount: 5,
          mediaSkipped: 2,
          textTruncated: 0,
          rejected: { citation_not_admitted: 1, attribution_not_admitted: 1 },
        },
      });
    }
    const chatMs = performance.now() - started;
    // Chatter only: the model answers with no memories; the commit still records the window.
    const quiet = chatEvents(501, 40).map((event) =>
      event.kind === "message" && event.text.startsWith("Fact")
        ? { ...event, text: "see you" }
        : event,
    );
    expect(await extractWindow(api, session, quiet)).toEqual({
      steps: ["validate", "extract", "replyability", "commit"],
      state: "succeeded",
      summary: {
        processedCount: 40,
        committedCount: 0,
        mediaSkipped: 1,
        textTruncated: 0,
        rejected: {},
      },
    });

    const extractions = api.llm.calls.flatMap((call) =>
      call.task === "extract_window" ? [call.input] : [],
    );
    expect(extractions).toHaveLength(6);
    // Every later window compared against the chat's earlier memories (memory context).
    expect(
      extractions.slice(1).every((input) => input.memories.length > 0),
    ).toBe(true);
    // The model saw message refs and text, never the device's ids.
    expect(JSON.stringify(extractions)).not.toContain("message-");
    // Prior memories come back quoted, their speakers named by this window's participant refs:
    // the stored speaker refs match the window's senders across commits and searches.
    expect(
      extractions
        .slice(1)
        .flatMap((input) => input.memories)
        .every((memory) => /^<memory speaker="p[12]"/u.test(memory.memory)),
    ).toBe(true);

    const tenant = new Database(join(api.tenantsRoot, `${api.tenantId}.db`), {
      readonly: true,
    });
    try {
      const count = (sql: string) =>
        (tenant.query(sql).get() as { n: number }).n;
      expect(count("SELECT COUNT(*) AS n FROM processing_receipts")).toBe(6);
      expect(count("SELECT COUNT(*) AS n FROM memories")).toBe(25);
      // Windows two to five each superseded one earlier memory and moved its date.
      expect(count("SELECT COUNT(*) AS n FROM memory_supersessions")).toBe(4);
      expect(count("SELECT COUNT(*) AS n FROM memory_active")).toBe(21);
      expect(
        count(
          "SELECT COUNT(*) AS n FROM calendar_entries WHERE previous_entry_id IS NOT NULL",
        ),
      ).toBe(4);
      // Each memory's speaker is the stored sender of the message it cites, and a subject is a sender of the chat.
      expect(
        count(
          `SELECT COUNT(*) AS n FROM memory_citations AS citation
           JOIN memories AS memory ON memory.id = citation.memory_id
           JOIN source_messages AS source ON source.id = citation.source_ref_id
           WHERE memory.speaker_ref = source.sender_ref`,
        ),
      ).toBe(25);
      expect(
        count(
          `SELECT COUNT(*) AS n FROM memories
           WHERE subject_ref IN (SELECT sender_ref FROM source_messages)`,
        ),
      ).toBe(5);
      // NOT INDEXED: plain SQLite would count the vector index's empty b-tree.
      expect(
        count("SELECT COUNT(*) AS n FROM memory_vectors NOT INDEXED"),
      ).toBe(25);
      // Every citation names a stored source of the chat, sent inside its memory's range, and
      // every fact message is cited by exactly the memory made from it.
      const citations = tenant
        .query(
          `SELECT memory.content, memory.source_start_at AS startAt, memory.source_end_at AS endAt,
             source.chat_key AS chatKey, source.source_message_id AS messageId, source.sent_at AS sentAt
           FROM memory_citations AS citation
           JOIN memories AS memory ON memory.id = citation.memory_id
           JOIN source_messages AS source ON source.id = citation.source_ref_id`,
        )
        .all() as Record<string, string>[];
      expect(citations).toHaveLength(25);
      for (const citation of citations) {
        expect(citation.chatKey).toBe(chatKeyOf(SYNTHETIC_CHAT));
        expect(
          citation.sentAt! >= citation.startAt! &&
            citation.sentAt! < citation.endAt!,
        ).toBe(true);
        const sequence = Number(citation.messageId!.replace("message-", ""));
        expect([sequence % 20, citation.content]).toEqual([
          0,
          expect.stringContaining(`Fact ${sequence}:`),
        ]);
      }
      // Identities and digests only: no message text reached the tenant DB.
      expect(
        JSON.stringify(tenant.query("SELECT * FROM source_messages").all()),
      ).not.toContain("ok haha");
    } finally {
      tenant.close();
    }
    // Dropped memories and skipped media are counted as metrics, not silent.
    const metrics = await (await fetch(`${api.privateUrl()}/metrics`)).text();
    expect(metrics).toContain(
      'memories_rejected_total{code="citation_not_admitted"} 5',
    );
    expect(metrics).toContain(
      'memories_rejected_total{code="attribution_not_admitted"} 5',
    );
    expect(metrics).toContain("extraction_media_skipped_total 11");
    createLogger({ service: "test", strict: true }).info(
      "worker.chat_extracted",
      {
        count: 500,
        durationMs: Math.round(chatMs),
      },
    );
  } finally {
    await api.cleanup();
  }
}, 120_000);
