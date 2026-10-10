import { afterEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  acquireChatLease,
  admitStagedBatch,
  type AuthenticatedDevice,
  type ChatLease,
} from "../../packages/ingest/src/chat-leases.js";
import { openScratchDatabase } from "../../packages/ingest/src/scratch.js";
import type { CanonicalChatRef } from "@telephone/contracts/source";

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

const openDatabases: Database[] = [];
const tempDirs: string[] = [];

afterEach(() => {
  for (const db of openDatabases) db.close();
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
  openDatabases.length = 0;
  tempDirs.length = 0;
});

function scratchPath(): string {
  const dir = mkdtempSync(join(tmpdir(), "telephone-scratch-migration-"));
  tempDirs.push(dir);
  return join(dir, "scratch.sqlite");
}

function openDatabase(path: r<string>): Database {
  const db = new Database(path, { create: true, strict: true });
  openDatabases.push(db);
  return db;
}

function legacyMigration(path: r<string>): string {
  return readFileSync(
    new URL(`../../packages/ingest/migrations/${path}`, import.meta.url),
    "utf8",
  );
}

type LegacyOccupancy = "empty" | "raw" | "receipt_only" | "orphan_partial";

const legacyBody = Uint8Array.of(
  0x7b,
  0x22,
  0x6c,
  0x65,
  0x67,
  0x61,
  0x63,
  0x79,
  0x22,
  0x7d,
);

function createLegacyV0(path: r<string>, occupancy: r<LegacyOccupancy>): void {
  const db = openDatabase(path);
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(legacyMigration("001-chat-leases.sql"));
  db.exec(legacyMigration("002-staged-batches.sql"));
  db.query<unknown, [string, number]>(
    "INSERT INTO scratch_reservation (id, tenant_id, worker_fence, state) VALUES (1, ?, ?, 'active')",
  ).run(identity.tenantId, identity.workerFence);
  const lease = acquireChatLease(db, identity, chat, 100, 1000);
  if (lease.kind !== "acquired") throw new Error(`Lease was ${lease.kind}`);

  if (occupancy === "receipt_only" || occupancy === "raw") {
    insertLegacyAdmission(db, "legacy-batch", legacyBody.byteLength);
  }
  if (occupancy === "raw") insertLegacyRawRows(db, "legacy-batch", legacyBody);
  if (occupancy === "orphan_partial") {
    db.exec("PRAGMA foreign_keys = OFF");
    insertLegacyRawRows(db, "orphan-batch", legacyBody);
  }
  db.close();
  openDatabases.pop();
}

function insertLegacyAdmission(
  db: r<Database>,
  batchId: r<string>,
  bytes: number,
): void {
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
    batchId,
    chat.network,
    chat.accountId,
    chat.realmId ?? "",
    chat.conversationId,
    identity.workerFence,
    "legacy-lease",
    1,
    bytes,
  );
}

function insertLegacyRawRows(
  db: r<Database>,
  batchId: r<string>,
  body: r<Uint8Array>,
): void {
  db.query<unknown, [string, string, string, Uint8Array, number, number]>(
    `INSERT INTO staged_batch_payloads
     (tenant_id, batch_id, connection_id, raw_body, byte_length, observation_count)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(
    identity.tenantId,
    batchId,
    "legacy-connection",
    body,
    body.byteLength,
    1,
  );
  db.query<
    unknown,
    [string, string, number, string, string, number, number, number, string]
  >(
    `INSERT INTO staged_batch_manifests
     (tenant_id, batch_id, chunk_index, source_day, timezone, first_index,
      observation_count, observed_bytes, state)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    identity.tenantId,
    batchId,
    0,
    "2026-09-29",
    "UTC",
    0,
    1,
    body.byteLength,
    "awaiting_normalization",
  );
}

function createLegacyV3(path: r<string>): void {
  createLegacyV0(path, "empty");
  const db = openDatabase(path);
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(legacyMigration("003-source-observations.sql"));
  db.exec("PRAGMA user_version = 3");
  const body = legacyBody;
  insertLegacyAdmission(db, "legacy-v3-batch", body.byteLength);
  db.query<
    unknown,
    [string, string, string, string, Uint8Array, number, number]
  >(
    `INSERT INTO staged_batch_payloads
     (tenant_id, batch_id, connection_id, connection_generation, raw_body, byte_length, observation_count)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    identity.tenantId,
    "legacy-v3-batch",
    "legacy-v3-connection",
    "legacy-v3-generation",
    body,
    body.byteLength,
    1,
  );
  db.query<
    unknown,
    [
      string,
      string,
      number,
      string,
      string,
      string,
      number,
      number,
      number,
      string,
    ]
  >(
    `INSERT INTO staged_batch_manifests
     (tenant_id, batch_id, chunk_index, partition_day, day_basis, timezone,
      first_index, observation_count, observed_bytes, state)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    identity.tenantId,
    "legacy-v3-batch",
    0,
    "2026-09-29",
    "provisional_source_timestamp",
    "UTC",
    0,
    1,
    body.byteLength,
    "awaiting_normalization",
  );
  db.close();
  openDatabases.pop();
}

interface LegacyState {
  userVersion: number;
  reservation: Reservation | null;
  leases: Array<{
    tenant_id: string;
    network: string;
    account_id: string;
    realm_id: string;
    conversation_id: string;
    device_id: string;
    session_id: string;
    lease_id: string;
    generation: number;
    worker_fence: number;
    expires_at_ms: number;
  }>;
  admitted: Array<{
    tenant_id: string;
    batch_id: string;
    worker_fence: number;
    declared_bytes: number;
  }>;
  payloads: Array<{
    tenant_id: string;
    batch_id: string;
    connection_id: string;
    raw_body: number[];
    byte_length: number;
    observation_count: number;
  }>;
  manifests: Array<{
    tenant_id: string;
    batch_id: string;
    chunk_index: number;
    source_day: string;
    timezone: string;
    first_index: number;
    observation_count: number;
    observed_bytes: number;
    state: string;
  }>;
}

interface Reservation {
  tenant_id: string;
  worker_fence: number;
  state: string;
}

interface LeaseState {
  tenant_id: string;
  network: string;
  account_id: string;
  realm_id: string;
  conversation_id: string;
  device_id: string;
  session_id: string;
  lease_id: string;
  generation: number;
  worker_fence: number;
  expires_at_ms: number;
}

interface CurrentScratchState {
  userVersion: number;
  reservation: Reservation | null;
  leases: LeaseState[];
  admitted: Array<{
    tenant_id: string;
    batch_id: string;
    network: string;
    account_id: string;
    realm_id: string;
    conversation_id: string;
    worker_fence: number;
    lease_id: string;
    generation: number;
    declared_bytes: number;
  }>;
  payloads: Array<{
    tenant_id: string;
    batch_id: string;
    connection_id: string;
    connection_generation: string;
    raw_body: number[];
    byte_length: number;
    observation_count: number;
  }>;
  manifests: Array<{
    tenant_id: string;
    batch_id: string;
    chunk_index: number;
    partition_day: string | null;
    day_basis: string;
    timezone: string;
    first_index: number;
    observation_count: number;
    observed_bytes: number;
    state: string;
  }>;
}

function reservationAndLeases(path: r<string>): {
  reservation: Reservation | null;
  leases: LeaseState[];
} {
  const db = openDatabase(path);
  const reservation =
    db
      .query<Reservation, []>(
        "SELECT tenant_id, worker_fence, state FROM scratch_reservation WHERE id = 1",
      )
      .get() ?? null;
  const leases = db
    .query<LeaseState, []>(
      `SELECT tenant_id, network, account_id, realm_id, conversation_id,
       device_id, session_id, lease_id, generation, worker_fence, expires_at_ms
       FROM chat_upload_leases ORDER BY tenant_id, network, account_id, realm_id, conversation_id`,
    )
    .all();
  db.close();
  openDatabases.pop();
  return { reservation, leases };
}

function currentState(path: r<string>): CurrentScratchState {
  const db = openDatabase(path);
  const version = db
    .query<{ user_version: number }, []>("PRAGMA user_version")
    .get();
  const reservation =
    db
      .query<Reservation, []>(
        "SELECT tenant_id, worker_fence, state FROM scratch_reservation WHERE id = 1",
      )
      .get() ?? null;
  const leases = db
    .query<LeaseState, []>(
      `SELECT tenant_id, network, account_id, realm_id, conversation_id,
     device_id, session_id, lease_id, generation, worker_fence, expires_at_ms
     FROM chat_upload_leases ORDER BY tenant_id, network, account_id, realm_id, conversation_id`,
    )
    .all();
  const admitted = db
    .query<CurrentScratchState["admitted"][number], []>(
      `SELECT tenant_id, batch_id, network, account_id, realm_id, conversation_id,
     worker_fence, lease_id, generation, declared_bytes
     FROM admitted_batches ORDER BY tenant_id, batch_id`,
    )
    .all();
  const payloads = db
    .query<
      Omit<CurrentScratchState["payloads"][number], "raw_body"> & {
        raw_body: Uint8Array;
      },
      []
    >(
      `SELECT tenant_id, batch_id, connection_id, connection_generation, raw_body,
     byte_length, observation_count FROM staged_batch_payloads ORDER BY tenant_id, batch_id`,
    )
    .all()
    .map(
      (
        row: r<
          Omit<CurrentScratchState["payloads"][number], "raw_body"> & {
            raw_body: Uint8Array;
          }
        >,
      ) => ({ ...row, raw_body: Array.from(row.raw_body) }),
    );
  const manifests = db
    .query<CurrentScratchState["manifests"][number], []>(
      `SELECT tenant_id, batch_id, chunk_index, partition_day, day_basis, timezone,
     first_index, observation_count, observed_bytes, state
     FROM staged_batch_manifests ORDER BY tenant_id, batch_id, chunk_index`,
    )
    .all();
  db.close();
  openDatabases.pop();
  if (version === null) throw new Error("Missing SQLite user_version");
  return {
    userVersion: version.user_version,
    reservation,
    leases,
    admitted,
    payloads,
    manifests,
  };
}

function encodedCurrentBody(
  connectionId: r<string>,
  connectionGeneration: r<string>,
  target: r<CanonicalChatRef>,
): Uint8Array {
  return new TextEncoder().encode(
    JSON.stringify({
      version: 2,
      connectionId,
      connectionGeneration,
      chat: target,
      after: "0",
      through: "1",
      observations: [
        {
          kind: "message",
          sequence: "1",
          eventId: "event-a",
          source: { chat: target, messageId: "message-a" },
          observedAt: "2026-09-29T10:00:00.000Z",
          senderId: "peer-a",
          sourceTimestamp: "2026-09-29T09:00:00.000Z",
          originalMessageAt: null,
          text: "synthetic staged content",
        },
      ],
    }),
  );
}

function legacyState(path: r<string>): LegacyState {
  const db = openDatabase(path);
  const version = db
    .query<{ user_version: number }, []>("PRAGMA user_version")
    .get();
  const reservation =
    db
      .query<Reservation, []>(
        "SELECT tenant_id, worker_fence, state FROM scratch_reservation WHERE id = 1",
      )
      .get() ?? null;
  const leases = db
    .query<LegacyState["leases"][number], []>(
      "SELECT tenant_id, network, account_id, realm_id, conversation_id, device_id, session_id, lease_id, generation, worker_fence, expires_at_ms FROM chat_upload_leases ORDER BY tenant_id, network, account_id, realm_id, conversation_id",
    )
    .all();
  const admitted = db
    .query<LegacyState["admitted"][number], []>(
      "SELECT tenant_id, batch_id, worker_fence, declared_bytes FROM admitted_batches ORDER BY tenant_id, batch_id",
    )
    .all();
  const payloads = db
    .query<
      Omit<LegacyState["payloads"][number], "raw_body"> & {
        raw_body: Uint8Array;
      },
      []
    >(
      "SELECT tenant_id, batch_id, connection_id, raw_body, byte_length, observation_count FROM staged_batch_payloads ORDER BY tenant_id, batch_id",
    )
    .all()
    .map(
      (
        row: r<
          Omit<LegacyState["payloads"][number], "raw_body"> & {
            raw_body: Uint8Array;
          }
        >,
      ) => ({ ...row, raw_body: Array.from(row.raw_body) }),
    );
  const manifests = db
    .query<LegacyState["manifests"][number], []>(
      "SELECT tenant_id, batch_id, chunk_index, source_day, timezone, first_index, observation_count, observed_bytes, state FROM staged_batch_manifests ORDER BY tenant_id, batch_id, chunk_index",
    )
    .all();
  db.close();
  openDatabases.pop();
  if (version === null) throw new Error("Missing SQLite user_version");
  return {
    userVersion: version.user_version,
    reservation,
    leases,
    admitted,
    payloads,
    manifests,
  };
}

function schemaObjects(
  path: r<string>,
): Array<{ type: string; name: string; sql: string | null }> {
  const db = openDatabase(path);
  const objects = db
    .query<{ type: string; name: string; sql: string | null }, []>(
      `SELECT type, name, sql FROM sqlite_master
     WHERE name LIKE 'scratch_%' OR name IN ('chat_upload_leases', 'admitted_batches',
                    'staged_batch_payloads', 'staged_batch_manifests')
     ORDER BY type, name`,
    )
    .all();
  db.close();
  openDatabases.pop();
  return objects;
}

function legacyV3State(path: r<string>): {
  reservation: Array<{
    tenant_id: string;
    worker_fence: number;
    state: string;
  }>;
  leases: Array<Record<string, unknown>>;
  admitted: Array<Record<string, unknown>>;
  payloads: Array<Record<string, unknown>>;
  manifests: Array<Record<string, unknown>>;
} {
  const db = openDatabase(path);
  const state = {
    reservation: db
      .query<{ tenant_id: string; worker_fence: number; state: string }, []>(
        "SELECT tenant_id, worker_fence, state FROM scratch_reservation",
      )
      .all(),
    leases: db
      .query<Record<string, unknown>, []>(
        "SELECT * FROM chat_upload_leases ORDER BY tenant_id, network, account_id, realm_id, conversation_id",
      )
      .all(),
    admitted: db
      .query<Record<string, unknown>, []>(
        "SELECT * FROM admitted_batches ORDER BY tenant_id, batch_id",
      )
      .all(),
    payloads: db
      .query<Record<string, unknown> & { raw_body: Uint8Array }, []>(
        "SELECT * FROM staged_batch_payloads ORDER BY tenant_id, batch_id",
      )
      .all()
      .map((row: r<Record<string, unknown> & { raw_body: Uint8Array }>) => ({
        ...row,
        raw_body: Array.from(row.raw_body),
      })),
    manifests: db
      .query<Record<string, unknown>, []>(
        "SELECT * FROM staged_batch_manifests ORDER BY tenant_id, batch_id, chunk_index",
      )
      .all(),
  };
  db.close();
  openDatabases.pop();
  return state;
}

function assertVersion4(db: r<Database>): void {
  const version = db
    .query<{ user_version: number }, []>("PRAGMA user_version")
    .get();
  expect(version?.user_version).toBe(4);
}

function leaseFor(db: r<Database>): ChatLease {
  const result = acquireChatLease(db, identity, chat, 100, 1000);
  if (result.kind !== "acquired") throw new Error(`Lease was ${result.kind}`);
  return result.lease;
}

for (const occupancy of ["raw", "receipt_only", "orphan_partial"] as const) {
  test(`occupied legacy v0 (${occupancy}) is rejected without changing state`, () => {
    const path = scratchPath();
    createLegacyV0(path, occupancy);
    const before = legacyState(path);
    expect(before.userVersion).toBe(0);
    expect(() =>
      openScratchDatabase(path, identity.tenantId, identity.workerFence),
    ).toThrow("Legacy scratch staging requires worker replacement");
    expect(legacyState(path)).toEqual(before);
  });
}

test("empty legacy v0 upgrades to v4 while preserving reservation and leases", () => {
  const path = scratchPath();
  createLegacyV0(path, "empty");
  const before = legacyState(path);
  expect(before.userVersion).toBe(0);
  expect(before.admitted).toEqual([]);
  expect(before.payloads).toEqual([]);
  expect(before.manifests).toEqual([]);

  const db = openScratchDatabase(path, identity.tenantId, identity.workerFence);
  openDatabases.push(db);
  assertVersion4(db);
  const payloadColumns = db
    .query<{ name: string }, []>("PRAGMA table_info(staged_batch_payloads)")
    .all()
    .map((column: r<{ name: string }>) => column.name);
  const manifestColumns = db
    .query<{ name: string }, []>("PRAGMA table_info(staged_batch_manifests)")
    .all()
    .map((column: r<{ name: string }>) => column.name);
  expect(payloadColumns).toContain("connection_generation");
  expect(manifestColumns).toContain("partition_day");
  expect(manifestColumns).toContain("day_basis");
  db.close();
  openDatabases.pop();

  expect(reservationAndLeases(path)).toEqual({
    reservation: before.reservation,
    leases: before.leases,
  });
});

test("fresh scratch opens at v4 with empty authenticated staging tables", () => {
  const path = scratchPath();
  const db = openScratchDatabase(path, identity.tenantId, identity.workerFence);
  openDatabases.push(db);
  assertVersion4(db);
  expect(db.query("PRAGMA temp_store").get()).toEqual({ temp_store: 2 });
  for (const table of [
    "scratch_worker_activation",
    "scratch_lease_operations",
    "scratch_stage_claims",
  ]) {
    expect(db.query(`SELECT * FROM ${table}`).all()).toEqual([]);
  }
  expect(
    db
      .query<{ tenant_id: string; worker_fence: number; state: string }, []>(
        "SELECT tenant_id, worker_fence, state FROM scratch_reservation WHERE id = 1",
      )
      .get(),
  ).toEqual({
    tenant_id: identity.tenantId,
    worker_fence: identity.workerFence,
    state: "active",
  });
});

test("v3 scratch migration adds authenticated staging metadata without changing legacy rows", () => {
  const path = scratchPath();
  createLegacyV3(path);
  const before = legacyV3State(path);
  const db = openScratchDatabase(path, identity.tenantId, identity.workerFence);
  openDatabases.push(db);
  assertVersion4(db);
  expect(legacyV3State(path)).toEqual(before);
  expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
  expect(
    db
      .query<{ table: string }, []>(
        "PRAGMA foreign_key_list(scratch_stage_claims)",
      )
      .all()
      .map((row: r<{ table: string }>) => row.table),
  ).toContain("admitted_batches");
  expect(
    db.query<{ temp_store: number }, []>("PRAGMA temp_store").get()?.temp_store,
  ).toBe(2);
  expect(
    db
      .query<{ count: number }, []>(
        "SELECT (SELECT count(*) FROM scratch_worker_activation) + (SELECT count(*) FROM scratch_lease_operations) + (SELECT count(*) FROM scratch_stage_claims) AS count",
      )
      .get()?.count,
  ).toBe(0);

  expect(() =>
    db
      .query(
        `INSERT INTO scratch_stage_claims
         (id, tenant_id, batch_id, reservation_id, grant_id, socket_id,
          admission_payload, batch_declaration_payload, body_sha256, body_bytes,
          observation_count, deadline_monotonic_ms, staged_at_ms)
         VALUES ('orphan', 'owner-a', 'missing-batch', 'reservation-a', 'grant-a',
          'socket-a', '{}', '{}', '${"a".repeat(64)}', 10, 1, 100, 90)`,
      )
      .run(),
  ).toThrow("FOREIGN KEY constraint failed");
  db.close();
  openDatabases.pop();
});

test("v3 authenticated staging migration rolls back its earlier table DDL on collision", () => {
  const path = scratchPath();
  createLegacyV3(path);
  const collision = openDatabase(path);
  collision.exec(
    "CREATE TABLE scratch_stage_claims (collision_marker TEXT NOT NULL)",
  );
  collision.close();
  openDatabases.pop();
  const before = legacyV3State(path);
  const schemaBefore = schemaObjects(path);
  expect(() =>
    openScratchDatabase(path, identity.tenantId, identity.workerFence),
  ).toThrow();
  expect(legacyV3State(path)).toEqual(before);
  expect(schemaObjects(path)).toEqual(schemaBefore);
});

test("failed staging DDL rolls back the earlier child-table drop", () => {
  const path = scratchPath();
  createLegacyV0(path, "empty");
  const db = openDatabase(path);
  db.exec(`DROP TABLE staged_batch_payloads;
    CREATE VIEW staged_batch_payloads AS
      SELECT NULL AS tenant_id, NULL AS batch_id, NULL AS connection_id,
             NULL AS raw_body, NULL AS byte_length, NULL AS observation_count
      WHERE 0;`);
  db.close();
  openDatabases.pop();
  const before = legacyState(path);
  const schemaBefore = schemaObjects(path);
  expect(() =>
    openScratchDatabase(path, identity.tenantId, identity.workerFence),
  ).toThrow();
  expect(legacyState(path)).toEqual(before);
  expect(schemaObjects(path)).toEqual(schemaBefore);
});

test("occupied scratch reopens at v4 with exact staged state and replay", () => {
  const path = scratchPath();
  const db = openScratchDatabase(path, identity.tenantId, identity.workerFence);
  openDatabases.push(db);
  const lease = leaseFor(db);
  const connectionId = "connection-a";
  const connectionGeneration = "connection-generation-a";
  const body = encodedCurrentBody(connectionId, connectionGeneration, chat);
  const binding = {
    batchId: "batch-a",
    connectionId,
    connectionGeneration,
    chat,
    leaseId: lease.leaseId,
    leaseGeneration: lease.generation,
    workerFence: identity.workerFence,
    declaredBytes: body.byteLength,
  };
  expect(admitStagedBatch(db, identity, lease, binding, body, "UTC", 110)).toBe(
    "admitted",
  );
  const before = currentState(path);
  expect(before.userVersion).toBe(4);
  expect(before.payloads).toHaveLength(1);
  expect(before.payloads[0]?.raw_body).toEqual(Array.from(body));
  expect(before.manifests).toHaveLength(1);
  db.close();
  openDatabases.pop();

  const reopened = openScratchDatabase(
    path,
    identity.tenantId,
    identity.workerFence,
  );
  openDatabases.push(reopened);
  assertVersion4(reopened);
  expect(currentState(path)).toEqual(before);
  expect(
    admitStagedBatch(reopened, identity, lease, binding, body, "UTC", 111),
  ).toBe("duplicate");
  expect(currentState(path)).toEqual(before);
});

for (const mismatch of [
  { name: "wrong owner", identity: { ...identity, tenantId: "owner-b" } },
  { name: "wrong fence", identity: { ...identity, workerFence: 8 } },
  { name: "terminal reservation", identity },
] as const) {
  test(`${mismatch.name} fails closed without changing a v0 database`, () => {
    const path = scratchPath();
    createLegacyV0(path, "empty");
    if (mismatch.name === "terminal reservation") {
      const db = openDatabase(path);
      db.query<unknown, []>(
        "UPDATE scratch_reservation SET state = 'terminal' WHERE id = 1",
      ).run();
      db.close();
      openDatabases.pop();
    }
    const before = legacyState(path);
    expect(() =>
      openScratchDatabase(
        path,
        mismatch.identity.tenantId,
        mismatch.identity.workerFence,
      ),
    ).toThrow("Scratch reservation does not match the active worker");
    expect(legacyState(path)).toEqual(before);
  });
}

test("future scratch schema version fails closed without changing state", () => {
  const path = scratchPath();
  createLegacyV0(path, "empty");
  const db = openDatabase(path);
  db.exec("PRAGMA user_version = 5");
  db.close();
  openDatabases.pop();
  const before = legacyState(path);
  expect(before.userVersion).toBe(5);
  expect(() =>
    openScratchDatabase(path, identity.tenantId, identity.workerFence),
  ).toThrow("Unsupported scratch schema version");
  expect(legacyState(path)).toEqual(before);
});
