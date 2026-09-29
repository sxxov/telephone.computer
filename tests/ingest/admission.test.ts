import { afterEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";

import type { UploadBinding } from "@telephone/contracts/ingest";
import type { CanonicalChatRef } from "@telephone/contracts/source";

import {
  acquireChatLease,
  admitStagedBatch,
  terminalReset,
  type AuthenticatedDevice,
  type ChatLease,
} from "../../packages/ingest/src/chat-leases.js";
import { openScratchDatabase } from "../../packages/ingest/src/scratch.js";

const identity: AuthenticatedDevice = {
  tenantId: "owner-a",
  deviceId: "phone-a",
  sessionId: "session-a",
  workerFence: 7,
};
const chat: CanonicalChatRef = {
  network: "whatsapp",
  accountId: "account-a",
  conversationId: "chat-a",
};

const databases: Database[] = [];

afterEach(() => {
  for (const db of databases) db.close();
  databases.length = 0;
});

function scratch(): Database {
  const db = openScratchDatabase(
    ":memory:",
    identity.tenantId,
    identity.workerFence,
  );
  databases.push(db);
  return db;
}

function leaseFor(
  db: r<Database>,
  target: r<CanonicalChatRef> = chat,
): ChatLease {
  const result = acquireChatLease(db, identity, target, 100, 1000);
  if (result.kind !== "acquired") throw new Error(`Lease was ${result.kind}`);
  return result.lease;
}

interface ObservationInput {
  observationId: string;
  messageId: string;
  occurredAt: string;
  text: string;
}

function observation(target: r<CanonicalChatRef>, input: r<ObservationInput>) {
  return {
    observationId: input.observationId,
    source: {
      chat: target,
      messageId: input.messageId,
      revisionId: `revision-${input.messageId}`,
    },
    occurredAt: input.occurredAt,
    observedAt: "2026-09-29T12:00:00.000Z",
    text: input.text,
  };
}

function encodedBody(
  target: r<CanonicalChatRef>,
  inputs: r<readonly ObservationInput[]> = [
    {
      observationId: "observation-a",
      messageId: "message-a",
      occurredAt: "2026-09-29T10:00:00.000Z",
      text: "synthetic text",
    },
  ],
): Uint8Array {
  return new TextEncoder().encode(
    JSON.stringify({
      version: 1,
      observations: inputs.map((input: r<ObservationInput>) =>
        observation(target, input),
      ),
    }),
  );
}

interface StagedFixture {
  binding: UploadBinding;
  body: Uint8Array;
}

function staged(
  lease: r<ChatLease>,
  batchId: r<string>,
  body: r<Uint8Array> = encodedBody(lease.chat),
): StagedFixture {
  return {
    binding: {
      batchId,
      connectionId: "connection-a",
      chat: lease.chat,
      leaseId: lease.leaseId,
      leaseGeneration: lease.generation,
      workerFence: identity.workerFence,
      declaredBytes: body.byteLength,
    },
    body,
  };
}

function admit(
  db: r<Database>,
  lease: r<ChatLease>,
  fixture: r<StagedFixture>,
  nowMs = 110,
): ReturnType<typeof admitStagedBatch> {
  return admitStagedBatch(
    db,
    identity,
    lease,
    fixture.binding,
    fixture.body,
    "UTC",
    nowMs,
  );
}

function rowCount(
  db: r<Database>,
  table:
    "admitted_batches" | "staged_batch_payloads" | "staged_batch_manifests",
): number {
  return (
    db
      .query<{ count: number }, []>(`SELECT count(*) AS count FROM ${table}`)
      .get()?.count ?? 0
  );
}

test("staging replays exact bytes and conflicts on same-length changed bytes", () => {
  const db = scratch();
  const lease = leaseFor(db);
  const firstBody = encodedBody(chat, [
    {
      observationId: "observation-a",
      messageId: "message-a",
      occurredAt: "2026-09-29T10:00:00.000Z",
      text: "same-size-A",
    },
  ]);
  const changedBody = encodedBody(chat, [
    {
      observationId: "observation-a",
      messageId: "message-a",
      occurredAt: "2026-09-29T10:00:00.000Z",
      text: "same-size-B",
    },
  ]);
  expect(changedBody.byteLength).toBe(firstBody.byteLength);
  const first = staged(lease, "batch-a", firstBody);
  expect(admit(db, lease, first)).toBe("admitted");
  expect(admit(db, lease, first, 111)).toBe("duplicate");
  expect(admit(db, lease, staged(lease, "batch-a", changedBody), 112)).toBe(
    "batch_conflict",
  );
});

test("staging owns its accepted bytes after the caller mutates its buffer", () => {
  const db = scratch();
  const lease = leaseFor(db);
  const fixture = staged(lease, "batch-owned-bytes");
  const original = Uint8Array.from(fixture.body);
  expect(admit(db, lease, fixture)).toBe("admitted");
  fixture.body.fill(0);
  const stored = db
    .query<{ raw_body: Uint8Array }, [string]>(
      "SELECT raw_body FROM staged_batch_payloads WHERE batch_id = ?",
    )
    .get("batch-owned-bytes");
  expect(stored?.raw_body).toEqual(original);
});

test("manifests split on UTC day and at the 25-observation chunk limit", () => {
  const db = scratch();
  const lease = leaseFor(db);
  const inputs: ObservationInput[] = [];
  for (let index = 0; index < 26; index++) {
    inputs.push({
      observationId: `observation-${index}`,
      messageId: `message-${index}`,
      occurredAt: `2026-09-28T10:${String(index % 60).padStart(2, "0")}:00.000Z`,
      text: `text-${index}`,
    });
  }
  inputs.push({
    observationId: "observation-next-day",
    messageId: "message-next-day",
    occurredAt: "2026-09-29T00:00:00.000Z",
    text: "next day",
  });
  expect(
    admit(db, lease, staged(lease, "batch-days", encodedBody(chat, inputs))),
  ).toBe("admitted");
  const manifests = db
    .query<
      {
        chunk_index: number;
        source_day: string;
        timezone: string;
        first_index: number;
        observation_count: number;
        state: string;
      },
      [string]
    >(
      `SELECT chunk_index, source_day, timezone, first_index, observation_count, state
       FROM staged_batch_manifests WHERE batch_id = ? ORDER BY chunk_index`,
    )
    .all("batch-days");
  expect(manifests).toEqual([
    {
      chunk_index: 0,
      source_day: "2026-09-28",
      timezone: "UTC",
      first_index: 0,
      observation_count: 25,
      state: "awaiting_normalization",
    },
    {
      chunk_index: 1,
      source_day: "2026-09-28",
      timezone: "UTC",
      first_index: 25,
      observation_count: 1,
      state: "awaiting_normalization",
    },
    {
      chunk_index: 2,
      source_day: "2026-09-29",
      timezone: "UTC",
      first_index: 26,
      observation_count: 1,
      state: "awaiting_normalization",
    },
  ]);
  const manifestColumns = db
    .query<{ name: string }, []>("PRAGMA table_info(staged_batch_manifests)")
    .all()
    .map((column: r<{ name: string }>) => column.name);
  expect(manifestColumns).not.toContain("raw_body");
  expect(manifestColumns).not.toContain("text");
});

test("UTF-8 byte counts are exact and invalid or oversized bodies are rejected", () => {
  const db = scratch();
  const lease = leaseFor(db);
  const multibyte = staged(
    lease,
    "batch-unicode",
    encodedBody(chat, [
      {
        observationId: "observation-unicode",
        messageId: "message-unicode",
        occurredAt: "2026-09-29T10:00:00.000Z",
        text: "雪",
      },
    ]),
  );
  expect(admit(db, lease, multibyte)).toBe("admitted");
  const payload = db
    .query<{ byte_length: number; raw_body: Uint8Array }, [string]>(
      "SELECT byte_length, raw_body FROM staged_batch_payloads WHERE batch_id = ?",
    )
    .get("batch-unicode");
  expect(payload?.byte_length).toBe(multibyte.body.byteLength);
  expect(payload?.raw_body.byteLength).toBe(multibyte.body.byteLength);
  expect(multibyte.body.byteLength).toBeGreaterThan(
    new TextDecoder().decode(multibyte.body).length,
  );

  const invalidBytes = Uint8Array.of(0xc3, 0x28);
  expect(
    admit(db, lease, staged(lease, "batch-invalid-utf8", invalidBytes)),
  ).toBe("invalid_payload");
  const oversized = new Uint8Array(1_048_577);
  expect(admit(db, lease, staged(lease, "batch-oversized", oversized))).toBe(
    "invalid_payload",
  );
});

test("wrong chat and duplicate observation IDs are rejected", () => {
  const db = scratch();
  const lease = leaseFor(db);
  const otherChat = { ...chat, conversationId: "chat-b" };
  const original = staged(lease, "batch-wrong-chat");
  expect(
    admit(db, lease, {
      ...original,
      binding: { ...original.binding, chat: otherChat },
    }),
  ).toBe("invalid_payload");

  const duplicateIds = encodedBody(chat, [
    {
      observationId: "same-observation",
      messageId: "message-a",
      occurredAt: "2026-09-29T10:00:00.000Z",
      text: "first",
    },
    {
      observationId: "same-observation",
      messageId: "message-b",
      occurredAt: "2026-09-29T10:01:00.000Z",
      text: "second",
    },
  ]);
  expect(
    admit(db, lease, staged(lease, "batch-duplicate-id", duplicateIds)),
  ).toBe("invalid_payload");
});

test("legacy metadata-only batch requests a reupload", () => {
  const db = scratch();
  const lease = leaseFor(db);
  const fixture = staged(lease, "batch-legacy");
  db.query<
    unknown,
    [
      string,
      string,
      string,
      string,
      string,
      string,
      number,
      string,
      number,
      number,
    ]
  >(
    `INSERT INTO admitted_batches
     (tenant_id, batch_id, network, account_id, realm_id, conversation_id,
      worker_fence, lease_id, generation, declared_bytes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    identity.tenantId,
    fixture.binding.batchId,
    fixture.binding.chat.network,
    fixture.binding.chat.accountId,
    fixture.binding.chat.realmId ?? "",
    fixture.binding.chat.conversationId,
    fixture.binding.workerFence,
    fixture.binding.leaseId,
    fixture.binding.leaseGeneration,
    fixture.binding.declaredBytes,
  );
  expect(admit(db, lease, fixture)).toBe("reupload_required");
});

test("a manifest failure rolls back the receipt and payload", () => {
  const db = scratch();
  const lease = leaseFor(db);
  const body = encodedBody(chat, [
    {
      observationId: "observation-one",
      messageId: "message-one",
      occurredAt: "2026-09-28T23:59:00.000Z",
      text: "one",
    },
    {
      observationId: "observation-two",
      messageId: "message-two",
      occurredAt: "2026-09-29T00:01:00.000Z",
      text: "two",
    },
  ]);
  db.exec(`CREATE TRIGGER reject_second_manifest
    BEFORE INSERT ON staged_batch_manifests
    WHEN NEW.chunk_index = 1
    BEGIN SELECT RAISE(ABORT, 'synthetic manifest failure'); END;`);
  expect(() => admit(db, lease, staged(lease, "batch-rollback", body))).toThrow(
    "synthetic manifest failure",
  );
  expect(rowCount(db, "admitted_batches")).toBe(0);
  expect(rowCount(db, "staged_batch_payloads")).toBe(0);
  expect(rowCount(db, "staged_batch_manifests")).toBe(0);
});

test("terminal reset cascades staged content and denies late admission", () => {
  const db = scratch();
  const lease = leaseFor(db);
  const fixture = staged(lease, "batch-reset");
  expect(admit(db, lease, fixture)).toBe("admitted");
  expect(rowCount(db, "staged_batch_payloads")).toBe(1);
  expect(rowCount(db, "staged_batch_manifests")).toBe(1);
  expect(terminalReset(db, identity)).toBe(true);
  expect(rowCount(db, "admitted_batches")).toBe(0);
  expect(rowCount(db, "staged_batch_payloads")).toBe(0);
  expect(rowCount(db, "staged_batch_manifests")).toBe(0);
  expect(admit(db, lease, fixture, 111)).toBe("reservation_unavailable");
});

test("pending batch capacity is bounded at 64", () => {
  const db = scratch();
  const lease = leaseFor(db);
  for (let index = 0; index < 64; index++) {
    expect(admit(db, lease, staged(lease, `batch-${index}`))).toBe("admitted");
  }
  expect(admit(db, lease, staged(lease, "batch-over-capacity"))).toBe(
    "capacity_exhausted",
  );
  expect(rowCount(db, "staged_batch_payloads")).toBe(64);
});
