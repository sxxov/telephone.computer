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
import {
  decodeStagingBody,
  type ProvisionalManifest,
} from "../../packages/ingest/src/admission.js";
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
  sequence?: string;
  observedAt?: string | null;
  originalMessageAt?: string | null;
}

const connectionId = "connection-a";
const connectionGeneration = "connection-generation-a";

function observation(
  target: r<CanonicalChatRef>,
  input: r<ObservationInput>,
  index: number,
) {
  return {
    kind: "message",
    sequence: input.sequence ?? String(index + 1),
    eventId: input.observationId,
    source: {
      chat: target,
      messageId: input.messageId,
    },
    senderId: `sender-${input.messageId}`,
    sourceTimestamp: input.occurredAt,
    originalMessageAt: input.originalMessageAt ?? null,
    observedAt:
      input.observedAt === undefined
        ? "2026-09-29T12:00:00.000Z"
        : input.observedAt,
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
  options: r<{
    after?: string;
    through?: string;
    connectionId?: string;
    connectionGeneration?: string;
  }> = {},
): Uint8Array {
  return new TextEncoder().encode(
    JSON.stringify({
      version: 2,
      connectionId: options.connectionId ?? connectionId,
      connectionGeneration:
        options.connectionGeneration ?? connectionGeneration,
      chat: target,
      after: options.after ?? "0",
      through: options.through ?? String(inputs.length),
      observations: inputs.map((input: r<ObservationInput>, index: r<number>) =>
        observation(target, input, index),
      ),
    }),
  );
}

function encodedObservationsBody(
  target: r<CanonicalChatRef>,
  observations: r<readonly unknown[]>,
  after: r<string> = "0",
  through: r<string> = String(observations.length),
): Uint8Array {
  return new TextEncoder().encode(
    JSON.stringify({
      version: 2,
      connectionId,
      connectionGeneration,
      chat: target,
      after,
      through,
      observations,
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
      connectionId,
      connectionGeneration,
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
        partition_day: string | null;
        day_basis: string;
        timezone: string;
        first_index: number;
        observation_count: number;
        state: string;
      },
      [string]
    >(
      `SELECT chunk_index, partition_day, day_basis, timezone, first_index, observation_count, state
       FROM staged_batch_manifests WHERE batch_id = ? ORDER BY chunk_index`,
    )
    .all("batch-days");
  expect(manifests).toEqual([
    {
      chunk_index: 0,
      partition_day: "2026-09-28",
      day_basis: "provisional_source_timestamp",
      timezone: "UTC",
      first_index: 0,
      observation_count: 25,
      state: "awaiting_normalization",
    },
    {
      chunk_index: 1,
      partition_day: "2026-09-28",
      day_basis: "provisional_source_timestamp",
      timezone: "UTC",
      first_index: 25,
      observation_count: 1,
      state: "awaiting_normalization",
    },
    {
      chunk_index: 2,
      partition_day: "2026-09-29",
      day_basis: "provisional_source_timestamp",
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

test("decoder accepts message, edit, part delete and parent delete for one parent", () => {
  const db = scratch();
  const lease = leaseFor(db);
  const fixture = staged(
    lease,
    "batch-change-kinds",
    encodedObservationsBody(
      chat,
      [
        {
          kind: "message",
          sequence: "101",
          eventId: "event-message",
          source: { chat, messageId: "same-parent" },
          senderId: "sender-a",
          sourceTimestamp: "2026-09-29T10:00:00.123456789Z",
          originalMessageAt: null,
          observedAt: null,
          text: "original",
        },
        {
          kind: "edit",
          sequence: "102",
          eventId: "event-edit",
          source: { chat, messageId: "same-parent", revisionId: "revision-a" },
          observedAt: "2026-09-29T10:01:00Z",
          text: "edited",
        },
        {
          kind: "delete_part",
          sequence: "103",
          eventId: "event-part-delete",
          source: { chat, messageId: "same-parent", partId: "" },
          observedAt: null,
        },
        {
          kind: "delete_message",
          sequence: "104",
          eventId: "event-parent-delete",
          source: { chat, messageId: "same-parent" },
          observedAt: null,
        },
      ],
      "100",
      "200",
    ),
  );
  const decoded = decodeStagingBody(fixture.body, fixture.binding);
  expect(decoded?.observationCount).toBe(4);
  expect(admit(db, lease, fixture)).toBe("admitted");
  const persisted = db
    .query<
      {
        chunk_index: number;
        day_basis: string;
        first_index: number;
        observation_count: number;
      },
      [string]
    >(
      `SELECT chunk_index, day_basis, first_index, observation_count
       FROM staged_batch_manifests WHERE batch_id = ? ORDER BY chunk_index`,
    )
    .all(fixture.binding.batchId);
  expect(persisted).toEqual([
    {
      chunk_index: 0,
      day_basis: "provisional_source_timestamp",
      first_index: 0,
      observation_count: 1,
    },
    {
      chunk_index: 1,
      day_basis: "unresolved",
      first_index: 1,
      observation_count: 3,
    },
  ]);
  expect(
    decoded?.manifests.map(
      (manifest: r<ProvisionalManifest>) => manifest.dayBasis,
    ),
  ).toEqual(["provisional_source_timestamp", "unresolved"]);
  expect(
    decoded?.manifests.map(
      (manifest: r<ProvisionalManifest>) => manifest.partitionDay,
    ),
  ).toEqual(["2026-09-29", null]);
});

test("decoder binds envelope handles, reply chat and exclusive account cursor window", () => {
  const db = scratch();
  const lease = leaseFor(db);
  const normal = staged(lease, "batch-boundary");
  const wrongHandle = staged(
    lease,
    "batch-wrong-handle",
    encodedBody(chat, undefined, { connectionId: "other-connection" }),
  );
  const wrongGeneration = staged(
    lease,
    "batch-wrong-generation",
    encodedBody(chat, undefined, { connectionGeneration: "other-generation" }),
  );
  expect(
    decodeStagingBody(normal.body, {
      ...normal.binding,
      connectionGeneration: "other-generation",
    }),
  ).toBeNull();
  expect(decodeStagingBody(wrongHandle.body, wrongHandle.binding)).toBeNull();
  expect(
    decodeStagingBody(wrongGeneration.body, wrongGeneration.binding),
  ).toBeNull();

  const invalidWindows: readonly (readonly [
    string,
    readonly unknown[],
    string,
    string,
  ])[] = [
    [
      "sequence at cursor",
      [
        {
          ...observation(
            chat,
            {
              observationId: "same",
              messageId: "m",
              occurredAt: "2026-09-29T10:00:00Z",
              text: "x",
            },
            0,
          ),
          sequence: "100",
        },
      ],
      "100",
      "101",
    ],
    [
      "sequence beyond through",
      [
        {
          ...observation(
            chat,
            {
              observationId: "same",
              messageId: "m",
              occurredAt: "2026-09-29T10:00:00Z",
              text: "x",
            },
            0,
          ),
          sequence: "102",
        },
      ],
      "100",
      "101",
    ],
    [
      "unordered sequence",
      [
        {
          ...observation(
            chat,
            {
              observationId: "one",
              messageId: "one",
              occurredAt: "2026-09-29T10:00:00Z",
              text: "x",
            },
            0,
          ),
          sequence: "102",
        },
        {
          ...observation(
            chat,
            {
              observationId: "two",
              messageId: "two",
              occurredAt: "2026-09-29T10:00:00Z",
              text: "x",
            },
            1,
          ),
          sequence: "101",
        },
      ],
      "100",
      "102",
    ],
    [
      "equal sequence",
      [
        {
          ...observation(
            chat,
            {
              observationId: "one",
              messageId: "one",
              occurredAt: "2026-09-29T10:00:00Z",
              text: "x",
            },
            0,
          ),
          sequence: "101",
        },
        {
          ...observation(
            chat,
            {
              observationId: "two",
              messageId: "two",
              occurredAt: "2026-09-29T10:01:00Z",
              text: "x",
            },
            1,
          ),
          sequence: "101",
        },
      ],
      "100",
      "200",
    ],
    [
      "duplicate kind part and revision with distinct event IDs",
      [
        {
          kind: "edit",
          sequence: "101",
          eventId: "edit-event-a",
          source: { chat, messageId: "same", revisionId: "revision-a" },
          observedAt: null,
          text: "first edit",
        },
        {
          kind: "edit",
          sequence: "102",
          eventId: "edit-event-b",
          source: { chat, messageId: "same", revisionId: "revision-a" },
          observedAt: null,
          text: "duplicate edit",
        },
      ],
      "100",
      "200",
    ],
  ];
  for (const [name, observations, after, through] of invalidWindows) {
    const body = encodedObservationsBody(chat, observations, after, through);
    const candidate = staged(lease, `batch-${name}`, body);
    expect(
      decodeStagingBody(candidate.body, candidate.binding),
      name,
    ).toBeNull();
  }

  const wrongReplyChat = encodedObservationsBody(chat, [
    {
      ...observation(
        chat,
        {
          observationId: "reply",
          messageId: "message",
          occurredAt: "2026-09-29T10:00:00Z",
          text: "x",
        },
        0,
      ),
      replyTo: {
        chat: { ...chat, conversationId: "other-chat" },
        messageId: "reply-target",
      },
    },
  ]);
  const replyFixture = staged(lease, "batch-wrong-reply-chat", wrongReplyChat);
  expect(decodeStagingBody(replyFixture.body, replyFixture.binding)).toBeNull();

  const maxSequence = "9223372036854775807";
  const maxBody = encodedObservationsBody(
    chat,
    [
      {
        ...observation(
          chat,
          {
            observationId: "max",
            messageId: "max-message",
            occurredAt: "2026-09-29T10:00:00Z",
            text: "x",
          },
          0,
        ),
        sequence: maxSequence,
      },
    ],
    "9223372036854775806",
    maxSequence,
  );
  const maxFixture = staged(lease, "batch-max-int64", maxBody);
  expect(
    decodeStagingBody(maxFixture.body, maxFixture.binding)?.observationCount,
  ).toBe(1);

  const gaps = staged(
    lease,
    "batch-sequence-gaps",
    encodedObservationsBody(
      chat,
      [
        {
          ...observation(
            chat,
            {
              observationId: "gap-a",
              messageId: "gap-a",
              occurredAt: "2026-09-29T10:00:00Z",
              text: "x",
            },
            0,
          ),
          sequence: "101",
        },
        {
          ...observation(
            chat,
            {
              observationId: "gap-b",
              messageId: "gap-b",
              occurredAt: "2026-09-29T10:01:00Z",
              text: "x",
            },
            1,
          ),
          sequence: "105",
        },
      ],
      "100",
      "200",
    ),
  );
  expect(decodeStagingBody(gaps.body, gaps.binding)?.observationCount).toBe(2);
});

test("decoder preserves nanos, validates UTC instants and does not truncate 32k text", () => {
  const db = scratch();
  const lease = leaseFor(db);
  const exactTime = "2026-09-29T10:00:00.123456789Z";
  const text = "雪".repeat(10_000);
  const fullBody = encodedBody(chat, [
    {
      observationId: "nanoseconds",
      messageId: "precise",
      occurredAt: exactTime,
      originalMessageAt: exactTime,
      text,
    },
  ]);
  const fixture = staged(lease, "batch-precise", fullBody);
  const decoded = decodeStagingBody(fullBody, fixture.binding);
  expect(decoded?.bytes).toEqual(fullBody);
  expect(new TextDecoder().decode(decoded?.bytes).includes(exactTime)).toBe(
    true,
  );
  expect(decoded?.manifests[0]).toMatchObject({
    partitionDay: "2026-09-29",
    dayBasis: "qualified_original",
  });
  expect(decoded?.manifests[0]?.observedBytes).toBeLessThan(
    fullBody.byteLength,
  );

  const exactLimit = staged(
    lease,
    "batch-exact-text-limit",
    encodedBody(chat, [
      {
        observationId: "exact-text",
        messageId: "exact-text",
        occurredAt: exactTime,
        text: "x".repeat(32_000),
      },
    ]),
  );
  expect(
    decodeStagingBody(exactLimit.body, exactLimit.binding)?.observationCount,
  ).toBe(1);
  const overLimit = staged(
    lease,
    "batch-over-text-limit",
    encodedBody(chat, [
      {
        observationId: "over-text",
        messageId: "over-text",
        occurredAt: exactTime,
        text: "x".repeat(32_001),
      },
    ]),
  );
  expect(decodeStagingBody(overLimit.body, overLimit.binding)).toBeNull();

  const impossibleDate = staged(
    lease,
    "batch-impossible-date",
    encodedBody(chat, [
      {
        observationId: "impossible",
        messageId: "bad-date",
        occurredAt: "2026-02-30T10:00:00Z",
        text: "x",
      },
    ]),
  );
  expect(
    decodeStagingBody(impossibleDate.body, impossibleDate.binding),
  ).toBeNull();
  const wrongOriginal = staged(
    lease,
    "batch-wrong-original",
    encodedBody(chat, [
      {
        observationId: "wrong-original",
        messageId: "bad-original",
        occurredAt: "2026-09-29T10:00:00Z",
        originalMessageAt: "2026-09-29T10:00:01Z",
        text: "x",
      },
    ]),
  );
  expect(
    decodeStagingBody(wrongOriginal.body, wrongOriginal.binding),
  ).toBeNull();
  const crossNetworkOriginal: CanonicalChatRef = {
    ...chat,
    network: "instagram",
  };
  const crossNetwork = staged(
    lease,
    "batch-cross-network-original",
    encodedBody(crossNetworkOriginal, [
      {
        observationId: "cross-network",
        messageId: "bad-network",
        occurredAt: "2026-09-29T10:00:00Z",
        originalMessageAt: "2026-09-29T10:00:00Z",
        text: "x",
      },
    ]),
  );
  expect(decodeStagingBody(crossNetwork.body, crossNetwork.binding)).toBeNull();
});

test("decoder splits provisional, qualified and unresolved day bases and byte chunks", () => {
  const db = scratch();
  const lease = leaseFor(db);
  const message = (
    index: r<number>,
    text: r<string>,
    originalMessageAt: r<string> | null = null,
  ) => ({
    kind: "message",
    sequence: String(index + 1),
    eventId: `event-${index}`,
    source: { chat, messageId: `message-${index}` },
    senderId: "sender",
    sourceTimestamp: "2026-09-28T10:00:00Z",
    originalMessageAt,
    observedAt: null,
    text,
  });
  const body = encodedObservationsBody(chat, [
    message(0, "provisional"),
    message(1, "qualified", "2026-09-28T10:00:00Z"),
    {
      kind: "edit",
      sequence: "3",
      eventId: "event-edit",
      source: { chat, messageId: "message-1", revisionId: "revision-1" },
      observedAt: null,
      text: "edit",
    },
    {
      kind: "delete_part",
      sequence: "4",
      eventId: "event-part-delete",
      source: { chat, messageId: "message-1", partId: "" },
      observedAt: null,
    },
  ]);
  const fixture = staged(lease, "batch-bases", body);
  const decoded = decodeStagingBody(body, fixture.binding);
  expect(
    decoded?.manifests.map((manifest: r<ProvisionalManifest>) => ({
      partitionDay: manifest.partitionDay,
      dayBasis: manifest.dayBasis,
      firstIndex: manifest.firstIndex,
      observationCount: manifest.observationCount,
    })),
  ).toEqual([
    {
      partitionDay: "2026-09-28",
      dayBasis: "provisional_source_timestamp",
      firstIndex: 0,
      observationCount: 1,
    },
    {
      partitionDay: "2026-09-28",
      dayBasis: "qualified_original",
      firstIndex: 1,
      observationCount: 1,
    },
    {
      partitionDay: null,
      dayBasis: "unresolved",
      firstIndex: 2,
      observationCount: 2,
    },
  ]);

  const largeBody = encodedObservationsBody(
    chat,
    Array.from({ length: 12 }, (_: r<unknown>, index: r<number>) =>
      message(index, "x".repeat(24_000)),
    ),
  );
  const large = staged(lease, "batch-byte-chunks", largeBody);
  const largeDecoded = decodeStagingBody(largeBody, large.binding);
  expect(largeDecoded?.manifests.length).toBe(2);
  expect(largeDecoded?.manifests[0]?.firstIndex).toBe(0);
  expect(largeDecoded?.manifests[0]?.observationCount).toBe(10);
  expect(largeDecoded?.manifests[1]?.firstIndex).toBe(10);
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
