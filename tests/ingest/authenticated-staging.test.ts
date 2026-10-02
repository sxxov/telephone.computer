import { afterEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";

import { IngestResource, type IngestScope } from "@telephone/contracts/control";
import type {
  IngestActivation,
  IngestSocketGrant,
  IngestServerFrame,
  StageAdmission,
  StageDeclaration,
} from "@telephone/contracts/ingest";
import type { CanonicalChatRef } from "@telephone/contracts/source";

import {
  AuthenticatedScratch,
  type ScratchClock,
} from "../../packages/ingest/src/chat-leases.js";
import { openScratchDatabase } from "../../packages/ingest/src/scratch.js";

const tenantId = "owner-a";
const workerFence = 7;
const reservationId = "reservation-a";
const reservationUntil = "2026-10-02T13:00:00.000Z";
const wallStart = Date.parse("2026-10-02T12:00:00.000Z");
const reservationDeadlineMono = 1_000_000;
const socketDeadlineMono = 900_000;
const resource = IngestResource.assert({
  slotId: "slot-a",
  workerId: "worker-a",
  machineId: "machine-a",
  volumeId: "volume-a",
  resourceGeneration: 1,
});
const chat: CanonicalChatRef = {
  network: "whatsapp",
  accountId: "account-a",
  conversationId: "chat-a",
};
const sourceInstance = "a".repeat(48);
const sourceGeneration = "b".repeat(48);
const linkEpoch = "c".repeat(48);

const databases: Database[] = [];

afterEach(() => {
  for (const db of databases) db.close();
  databases.length = 0;
});

interface MutableClock {
  wall: number;
  mono: number;
  monotonicReads: number[] | null;
}

interface ScratchFixture {
  db: Database;
  scratch: AuthenticatedScratch;
  activation: IngestActivation;
  clock: ScratchClock;
  state: MutableClock;
}

function openFixture(): ScratchFixture {
  const state: MutableClock = {
    wall: wallStart,
    mono: 100,
    monotonicReads: null,
  };
  const clock: ScratchClock = {
    wallNow: () => state.wall,
    monotonicNow: () => state.monotonicReads?.shift() ?? state.mono,
  };
  const db = openScratchDatabase(":memory:", tenantId, workerFence);
  databases.push(db);
  const activation: IngestActivation = {
    kind: "activation",
    resource,
    reservationId,
    tenantId,
    workerFence,
    reservationUntil,
    remainingMs: 120_000,
  };
  const scratch = new AuthenticatedScratch(
    db,
    activation,
    reservationDeadlineMono,
    clock,
  );
  return { db, scratch, activation, clock, state };
}

function makeScope(overrides: r<Partial<IngestScope>> = {}): IngestScope {
  return {
    actorId: tenantId,
    sessionId: "session-a",
    registrationId: "registration-a",
    sourceLinkId: "source-link-a",
    ownerConnectionId: "owner-connection-a",
    connectionId: sourceInstance,
    connectionGeneration: sourceGeneration,
    linkEpoch,
    groupId: "paid-group-a",
    chat,
    accessRevision: 3,
    ruleRevision: 2,
    assignmentId: "assignment-a",
    assignmentEpoch: 4,
    ...overrides,
  };
}

function makeGrant(
  overrides: r<Partial<IngestSocketGrant>> = {},
): IngestSocketGrant {
  return {
    scope: makeScope(),
    resource,
    reservationId,
    reservationUntil,
    workerFence,
    grantId: "grant-a",
    socketId: "socket-a",
    socketUntil: "2026-10-02T12:10:00.000Z",
    ...overrides,
  };
}

function acquire(
  scratch: r<AuthenticatedScratch>,
  grant: r<IngestSocketGrant> = makeGrant(),
  operationId = "lease-op-a",
  deadline = socketDeadlineMono,
): IngestServerFrame {
  return scratch.acquire(grant, operationId, deadline);
}

function leaseParts(result: r<IngestServerFrame>): {
  leaseId: string;
  generation: number;
} {
  if (result.kind !== "lease") throw new Error(`Lease was ${result.kind}`);
  return result.lease;
}

function leaseOperations(db: r<Database>): number {
  return (
    db
      .query<{ count: number }, []>(
        "SELECT count(*) AS count FROM scratch_lease_operations",
      )
      .get()?.count ?? 0
  );
}

function tableCount(
  db: r<Database>,
  table:
    | "chat_upload_leases"
    | "admitted_batches"
    | "staged_batch_payloads"
    | "staged_batch_manifests"
    | "scratch_stage_claims",
): number {
  return (
    db
      .query<{ count: number }, []>(`SELECT count(*) AS count FROM ${table}`)
      .get()?.count ?? 0
  );
}

function encodeBody(
  scope: r<IngestScope>,
  text = "synthetic message",
): Uint8Array {
  return new TextEncoder().encode(
    JSON.stringify({
      version: 2,
      connectionId: scope.connectionId,
      connectionGeneration: scope.connectionGeneration,
      chat: scope.chat,
      after: "0",
      through: "1",
      observations: [
        {
          kind: "message",
          sequence: "1",
          eventId: "event-a",
          source: { chat: scope.chat, messageId: "message-a" },
          senderId: "sender-a",
          sourceTimestamp: "2026-10-02T11:00:00.000Z",
          originalMessageAt: "2026-10-02T11:00:00.000Z",
          observedAt: "2026-10-02T11:00:01.000Z",
          text,
        },
      ],
    }),
  );
}

function stageInput(
  grant: r<IngestSocketGrant>,
  lease: r<{ leaseId: string; generation: number }>,
  overrides: r<Partial<StageDeclaration>> = {},
  claimId = "claim-a",
  text = "synthetic message",
): { admission: StageAdmission; bytes: Uint8Array } {
  const bytes = encodeBody(grant.scope, text);
  const bodySha256 = createHash("sha256").update(bytes).digest("hex");
  const declaration: StageDeclaration = {
    version: 1,
    kind: "declare",
    operationId: "stage-op-a",
    batchId: "batch-a",
    leaseId: lease.leaseId,
    leaseGeneration: lease.generation,
    scopeId: "1",
    windowId: "1",
    windowAfter: "0",
    windowThrough: "1",
    windowIdentityDigest: "a".repeat(64),
    subsetAfter: "0",
    subsetThrough: "1",
    encoderVersion: 1,
    bodySha256,
    bodyBytes: bytes.byteLength,
    observationCount: 1,
    ...overrides,
  };
  return {
    admission: { claimId, grant, declaration, remainingMs: 5000 },
    bytes,
  };
}

test("lease operation replay survives a fresh socket while changed scope conflicts", () => {
  const { db, scratch } = openFixture();
  const firstGrant = makeGrant();
  const initial = acquire(scratch, firstGrant, "lease-op-replay");
  const lease = leaseParts(initial);
  const freshGrant = makeGrant({ grantId: "grant-b", socketId: "socket-b" });

  expect(acquire(scratch, freshGrant, "lease-op-replay")).toEqual(initial);
  expect(
    acquire(
      scratch,
      makeGrant({ scope: makeScope({ groupId: "other-group" }) }),
      "lease-op-replay",
    ),
  ).toEqual({ kind: "operation_conflict" });
  expect(
    scratch.leaseRemaining(
      freshGrant,
      lease.leaseId,
      lease.generation,
      910_000,
    ),
  ).toBeGreaterThan(0);
  expect(leaseOperations(db)).toBe(1);
});

test("scratch activation cannot be reconstructed over its existing lifetime", () => {
  const { db, activation, clock } = openFixture();

  expect(
    () =>
      new AuthenticatedScratch(
        db,
        activation,
        reservationDeadlineMono + 100_000,
        clock,
      ),
  ).toThrow("Scratch activation already captured");
  expect(tableCount(db, "scratch_stage_claims")).toBe(0);
  expect(leaseOperations(db)).toBe(0);
});

test("an expired lease operation cannot reacquire its old lease", () => {
  const { db, scratch, state } = openFixture();
  const result = acquire(scratch);
  const lease = leaseParts(result);
  state.mono += result.kind === "lease" ? result.lease.remainingMs : 0;

  expect(acquire(scratch)).toEqual({ kind: "lease_expired" });
  expect(leaseOperations(db)).toBe(1);
  expect(
    db
      .query<{ lease_id: string; generation: number }, [string]>(
        "SELECT lease_id,generation FROM scratch_lease_operations WHERE operation_id=?",
      )
      .get("lease-op-a"),
  ).toEqual({ lease_id: lease.leaseId, generation: lease.generation });
});

test("a forward wall-clock jump cannot steal a live monotonic chat lease", () => {
  const { scratch, state } = openFixture();
  expect(acquire(scratch).kind).toBe("lease");
  state.wall += 60_000;

  expect(
    acquire(
      scratch,
      makeGrant({
        scope: makeScope({
          registrationId: "registration-b",
          sessionId: "session-b",
        }),
        grantId: "grant-b",
        socketId: "socket-b",
      }),
      "other-lease-op",
    ),
  ).toEqual({
    kind: "chat_upload_locked",
  });
});

test("lease operations remain bounded after successful releases", () => {
  const { db, scratch, state } = openFixture();
  const grant = makeGrant();
  for (let index = 0; index < 64; index++) {
    const acquired = acquire(scratch, grant, `lease-op-${index}`);
    const lease = leaseParts(acquired);
    expect(
      scratch.release(
        grant,
        lease.leaseId,
        lease.generation,
        socketDeadlineMono,
      ),
    ).toBe(true);
    state.mono += 1;
  }

  expect(acquire(scratch, grant, "lease-op-over-cap")).toEqual({
    kind: "attempts_exhausted",
  });
  expect(leaseOperations(db)).toBe(64);
});

test("stage validates exact v2 bytes, count, subset range and grant binding", () => {
  const { db, scratch } = openFixture();
  const grant = makeGrant();
  const lease = leaseParts(acquire(scratch, grant));
  const valid = stageInput(grant, lease);

  expect(
    scratch.stage(
      {
        ...valid.admission,
        declaration: {
          ...valid.admission.declaration,
          bodySha256: "f".repeat(64),
        },
      },
      valid.bytes,
      800_000,
    ),
  ).toEqual({ kind: "invalid_payload" });
  expect(
    scratch.stage(
      {
        ...valid.admission,
        declaration: {
          ...valid.admission.declaration,
          observationCount: 2,
        },
      },
      valid.bytes,
      800_000,
    ),
  ).toEqual({ kind: "invalid_payload" });
  expect(
    scratch.stage(
      {
        ...valid.admission,
        declaration: {
          ...valid.admission.declaration,
          windowThrough: "2",
          subsetThrough: "2",
        },
      },
      valid.bytes,
      800_000,
    ),
  ).toEqual({ kind: "invalid_payload" });
  expect(
    scratch.stage(
      {
        ...valid.admission,
        grant: makeGrant({
          scope: makeScope({ connectionId: "d".repeat(48) }),
        }),
      },
      valid.bytes,
      800_000,
    ),
  ).toEqual({ kind: "invalid_payload" });
  expect(
    scratch.stage(
      {
        ...valid.admission,
        declaration: { ...valid.admission.declaration, leaseId: "other-lease" },
      },
      valid.bytes,
      800_000,
    ),
  ).toEqual({ kind: "lease_expired" });
  expect(tableCount(db, "admitted_batches")).toBe(0);
});

test("duplicate staging under a fresh claim appends immutable claim history", () => {
  const { db, scratch } = openFixture();
  const grant = makeGrant();
  const lease = leaseParts(acquire(scratch, grant));
  const first = stageInput(grant, lease, {}, "claim-a");
  expect(scratch.stage(first.admission, first.bytes, 800_000)).toMatchObject({
    kind: "received",
    batchId: "batch-a",
    workerFence,
  });

  const secondGrant = makeGrant({ grantId: "grant-b", socketId: "socket-b" });
  const second = stageInput(secondGrant, lease, {}, "claim-b");
  expect(scratch.stage(second.admission, second.bytes, 800_000)).toMatchObject({
    kind: "received",
    batchId: "batch-a",
    workerFence,
  });
  expect(tableCount(db, "scratch_stage_claims")).toBe(2);
  expect(tableCount(db, "staged_batch_payloads")).toBe(1);
  expect(
    db
      .query<{ id: string; grant_id: string }, []>(
        "SELECT id,grant_id FROM scratch_stage_claims ORDER BY id",
      )
      .all(),
  ).toEqual([
    { id: "claim-a", grant_id: "grant-a" },
    { id: "claim-b", grant_id: "grant-b" },
  ]);

  for (let index = 2; index < 64; index++) {
    const nextGrant = makeGrant({
      grantId: `grant-${index}`,
      socketId: `socket-${index}`,
    });
    const next = stageInput(nextGrant, lease, {}, `claim-${index}`);
    expect(scratch.stage(next.admission, next.bytes, 800_000).kind).toBe(
      "received",
    );
  }
  const overCap = stageInput(
    makeGrant({ grantId: "grant-over-cap", socketId: "socket-over-cap" }),
    lease,
    {},
    "claim-over-cap",
  );
  expect(scratch.stage(overCap.admission, overCap.bytes, 800_000)).toEqual({
    kind: "attempts_exhausted",
  });
  expect(tableCount(db, "scratch_stage_claims")).toBe(64);
  expect(tableCount(db, "staged_batch_payloads")).toBe(1);
  expect(
    db
      .query<{ raw_body: Uint8Array }, [string, string]>(
        "SELECT raw_body FROM staged_batch_payloads WHERE tenant_id=? AND batch_id=?",
      )
      .get(tenantId, "batch-a")?.raw_body,
  ).toEqual(first.bytes);
});

test("committed received metadata is read from the exact staged scratch claim", () => {
  const { db, scratch } = openFixture();
  const grant = makeGrant();
  const lease = leaseParts(acquire(scratch, grant));
  const staged = stageInput(grant, lease, {}, "claim-committed-metadata");
  expect(scratch.stage(staged.admission, staged.bytes, 800_000)).toMatchObject({
    kind: "received",
    batchId: staged.admission.declaration.batchId,
  });

  expect(scratch.readCommittedReceived(staged.admission.claimId)).toEqual({
    claimId: staged.admission.claimId,
    grant,
    declaration: staged.admission.declaration,
    members: [
      {
        sequence: "1",
        eventId: "event-a",
        observedAt: "2026-10-02T11:00:01.000Z",
        kind: "message",
        source: {
          chat,
          messageId: "message-a",
        },
        sourceTimestamp: "2026-10-02T11:00:00.000Z",
        originalMessageAt: "2026-10-02T11:00:00.000Z",
      },
    ],
  });
  const encoded = JSON.stringify(
    scratch.readCommittedReceived(staged.admission.claimId),
  );
  expect(encoded).not.toContain("synthetic message");
  expect(encoded).not.toContain("sender-a");

  db.query<unknown, [Uint8Array, string, string]>(
    "UPDATE staged_batch_payloads SET raw_body=? WHERE tenant_id=? AND batch_id=?",
  ).run(encodeBody(grant.scope, "different message"), tenantId, "batch-a");
  expect(scratch.readCommittedReceived(staged.admission.claimId)).toBeNull();
});

test("post-lock and post-write expiry leave no unauthorized scratch rows", () => {
  const { db, scratch, state } = openFixture();
  state.monotonicReads = [800_000];
  expect(
    acquire(scratch, makeGrant(), "lease-op-expired-after-lock", 800_000),
  ).toEqual({
    kind: "reservation_unavailable",
  });
  expect(tableCount(db, "chat_upload_leases")).toBe(0);
  expect(leaseOperations(db)).toBe(0);

  state.monotonicReads = null;
  const grant = makeGrant();
  const lease = leaseParts(acquire(scratch, grant));
  const originalExpiry = db
    .query<{ expires_at_ms: number }, [string, string, string, string, string]>(
      `SELECT expires_at_ms FROM chat_upload_leases
       WHERE tenant_id=? AND network=? AND account_id=? AND realm_id=? AND conversation_id=?`,
    )
    .get(
      tenantId,
      chat.network,
      chat.accountId,
      chat.realmId ?? "",
      chat.conversationId,
    )?.expires_at_ms;
  state.monotonicReads = [100, socketDeadlineMono];
  expect(
    scratch.release(grant, lease.leaseId, lease.generation, socketDeadlineMono),
  ).toBe(false);
  expect(
    db
      .query<
        { expires_at_ms: number },
        [string, string, string, string, string]
      >(
        `SELECT expires_at_ms FROM chat_upload_leases
         WHERE tenant_id=? AND network=? AND account_id=? AND realm_id=? AND conversation_id=?`,
      )
      .get(
        tenantId,
        chat.network,
        chat.accountId,
        chat.realmId ?? "",
        chat.conversationId,
      )?.expires_at_ms,
  ).toBe(originalExpiry);

  state.monotonicReads = null;
  expect(
    scratch.leaseRemaining(
      grant,
      lease.leaseId,
      lease.generation,
      socketDeadlineMono,
    ),
  ).toBeGreaterThan(0);
  const stage = stageInput(grant, lease);
  state.monotonicReads = [100, 800_000];
  expect(scratch.stage(stage.admission, stage.bytes, 800_000)).toEqual({
    kind: "lease_expired",
  });
  expect(tableCount(db, "admitted_batches")).toBe(0);
  expect(tableCount(db, "staged_batch_payloads")).toBe(0);
  expect(tableCount(db, "staged_batch_manifests")).toBe(0);
  expect(tableCount(db, "scratch_stage_claims")).toBe(0);
});

test("authenticated scratch denies lease and stage work after terminal marking", () => {
  const { db, scratch } = openFixture();
  const grant = makeGrant();
  const lease = leaseParts(acquire(scratch, grant));
  const stage = stageInput(grant, lease);
  db.query<unknown, []>(
    "UPDATE scratch_reservation SET state='terminal' WHERE id=1",
  ).run();

  expect(acquire(scratch, grant, "after-terminal")).toEqual({
    kind: "reservation_unavailable",
  });
  expect(scratch.stage(stage.admission, stage.bytes, 800_000)).toEqual({
    kind: "lease_expired",
  });
  expect(
    scratch.release(grant, lease.leaseId, lease.generation, socketDeadlineMono),
  ).toBe(false);
});
