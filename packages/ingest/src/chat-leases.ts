import type { UploadBinding } from "@telephone/contracts/ingest";
import type { CanonicalChatRef } from "@telephone/contracts/source";
import type { Database } from "bun:sqlite";

import { decodeStagingBody } from "./admission.js";

export interface AuthenticatedDevice {
  tenantId: string;
  deviceId: string;
  sessionId: string;
  workerFence: number;
}

export interface ChatLease {
  chat: CanonicalChatRef;
  leaseId: string;
  generation: number;
  expiresAtMs: number;
}

export type AcquireResult =
  | { kind: "acquired"; lease: ChatLease }
  | { kind: "chat_upload_locked" }
  | { kind: "reservation_unavailable" };

export type AdmissionResult =
  | "admitted"
  | "duplicate"
  | "batch_conflict"
  | "invalid_payload"
  | "capacity_exhausted"
  | "reupload_required"
  | "stale_lease"
  | "reservation_unavailable";

const MAX_STAGED_BATCHES = 64;
const MAX_STAGED_BYTES = 16 * 1_048_576;

function activeReservation(
  db: r<Database>,
  identity: r<AuthenticatedDevice>,
): boolean {
  return (
    db
      .query<{ id: number }, [string, number]>(
        "SELECT id FROM scratch_reservation WHERE id = 1 AND tenant_id = ? AND worker_fence = ? AND state = 'active'",
      )
      .get(identity.tenantId, identity.workerFence) !== null
  );
}

function validClock(nowMs: number, durationMs: number): number {
  const expiresAtMs = nowMs + durationMs;
  if (
    !Number.isSafeInteger(nowMs) ||
    nowMs < 0 ||
    !Number.isSafeInteger(durationMs) ||
    durationMs <= 0 ||
    !Number.isSafeInteger(expiresAtMs)
  ) {
    throw new RangeError("Invalid server lease time");
  }
  return expiresAtMs;
}

function currentLease(
  db: r<Database>,
  identity: r<AuthenticatedDevice>,
  lease: r<ChatLease>,
  nowMs: number,
): boolean {
  return (
    db
      .query<
        { lease_id: string },
        [
          string,
          string,
          string,
          string,
          string,
          string,
          string,
          string,
          number,
          number,
          number,
        ]
      >(
        `SELECT lease_id FROM chat_upload_leases
       WHERE tenant_id = ? AND network = ? AND account_id = ? AND realm_id = ? AND conversation_id = ?
         AND device_id = ? AND session_id = ? AND lease_id = ? AND generation = ?
         AND worker_fence = ? AND expires_at_ms > ?`,
      )
      .get(
        identity.tenantId,
        lease.chat.network,
        lease.chat.accountId,
        lease.chat.realmId ?? "",
        lease.chat.conversationId,
        identity.deviceId,
        identity.sessionId,
        lease.leaseId,
        lease.generation,
        identity.workerFence,
        nowMs,
      ) !== null
  );
}

export function acquireChatLease(
  db: wr<Database>,
  identity: r<AuthenticatedDevice>,
  chat: r<CanonicalChatRef>,
  nowMs: number,
  durationMs: number,
): AcquireResult {
  const expiresAtMs = validClock(nowMs, durationMs);
  return db
    .transaction((): AcquireResult => {
      if (!activeReservation(db, identity))
        return { kind: "reservation_unavailable" };

      const existing = db
        .query<
          { generation: number; expires_at_ms: number },
          [string, string, string, string, string]
        >(
          `SELECT generation, expires_at_ms FROM chat_upload_leases
         WHERE tenant_id = ? AND network = ? AND account_id = ? AND realm_id = ? AND conversation_id = ?`,
        )
        .get(
          identity.tenantId,
          chat.network,
          chat.accountId,
          chat.realmId ?? "",
          chat.conversationId,
        );
      if (existing !== null && existing.expires_at_ms > nowMs) {
        return { kind: "chat_upload_locked" };
      }

      const leaseId = crypto.randomUUID();
      const generation = existing === null ? 1 : existing.generation + 1;
      if (!Number.isSafeInteger(generation))
        throw new RangeError("Lease generation exhausted");
      if (existing === null) {
        db.query<
          unknown,
          [
            string,
            string,
            string,
            string,
            string,
            string,
            string,
            string,
            number,
            number,
            number,
          ]
        >(
          `INSERT INTO chat_upload_leases
         (tenant_id, network, account_id, realm_id, conversation_id, device_id, session_id,
          lease_id, generation, worker_fence, expires_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          identity.tenantId,
          chat.network,
          chat.accountId,
          chat.realmId ?? "",
          chat.conversationId,
          identity.deviceId,
          identity.sessionId,
          leaseId,
          generation,
          identity.workerFence,
          expiresAtMs,
        );
      } else {
        const change = db
          .query<
            unknown,
            [
              string,
              string,
              string,
              number,
              number,
              number,
              string,
              string,
              string,
              string,
              string,
              number,
            ]
          >(
            `UPDATE chat_upload_leases
         SET device_id = ?, session_id = ?, lease_id = ?, generation = ?, worker_fence = ?, expires_at_ms = ?
         WHERE tenant_id = ? AND network = ? AND account_id = ? AND realm_id = ? AND conversation_id = ?
           AND expires_at_ms <= ?`,
          )
          .run(
            identity.deviceId,
            identity.sessionId,
            leaseId,
            generation,
            identity.workerFence,
            expiresAtMs,
            identity.tenantId,
            chat.network,
            chat.accountId,
            chat.realmId ?? "",
            chat.conversationId,
            nowMs,
          );
        if (change.changes !== 1) return { kind: "chat_upload_locked" };
      }
      return {
        kind: "acquired",
        lease: { chat, leaseId, generation, expiresAtMs },
      };
    })
    .immediate();
}

export function renewChatLease(
  db: wr<Database>,
  identity: r<AuthenticatedDevice>,
  lease: r<ChatLease>,
  nowMs: number,
  durationMs: number,
): boolean {
  const expiresAtMs = validClock(nowMs, durationMs);
  return db
    .transaction((): boolean => {
      if (
        !activeReservation(db, identity) ||
        !currentLease(db, identity, lease, nowMs)
      )
        return false;
      const change = db
        .query<
          unknown,
          [
            number,
            string,
            string,
            string,
            string,
            string,
            string,
            string,
            string,
            number,
            number,
            number,
          ]
        >(
          `UPDATE chat_upload_leases SET expires_at_ms = max(expires_at_ms, ?)
         WHERE tenant_id = ? AND network = ? AND account_id = ? AND realm_id = ? AND conversation_id = ?
           AND device_id = ? AND session_id = ? AND lease_id = ? AND generation = ?
           AND worker_fence = ? AND expires_at_ms > ?`,
        )
        .run(
          expiresAtMs,
          identity.tenantId,
          lease.chat.network,
          lease.chat.accountId,
          lease.chat.realmId ?? "",
          lease.chat.conversationId,
          identity.deviceId,
          identity.sessionId,
          lease.leaseId,
          lease.generation,
          identity.workerFence,
          nowMs,
        );
      return change.changes === 1;
    })
    .immediate();
}

export function releaseChatLease(
  db: wr<Database>,
  identity: r<AuthenticatedDevice>,
  lease: r<ChatLease>,
  nowMs: number,
): boolean {
  if (!Number.isSafeInteger(nowMs) || nowMs < 0)
    throw new RangeError("Invalid server time");
  return db
    .transaction((): boolean => {
      if (
        !activeReservation(db, identity) ||
        !currentLease(db, identity, lease, nowMs)
      )
        return false;
      const change = db
        .query<
          unknown,
          [
            string,
            string,
            string,
            string,
            string,
            string,
            string,
            string,
            number,
            number,
            number,
          ]
        >(
          `UPDATE chat_upload_leases SET expires_at_ms = 0
       WHERE tenant_id = ? AND network = ? AND account_id = ? AND realm_id = ? AND conversation_id = ?
         AND device_id = ? AND session_id = ? AND lease_id = ? AND generation = ?
         AND worker_fence = ? AND expires_at_ms > ?`,
        )
        .run(
          identity.tenantId,
          lease.chat.network,
          lease.chat.accountId,
          lease.chat.realmId ?? "",
          lease.chat.conversationId,
          identity.deviceId,
          identity.sessionId,
          lease.leaseId,
          lease.generation,
          identity.workerFence,
          nowMs,
        );
      return change.changes === 1;
    })
    .immediate();
}

export function admitStagedBatch(
  db: wr<Database>,
  identity: r<AuthenticatedDevice>,
  lease: r<ChatLease>,
  binding: r<UploadBinding>,
  suppliedBytes: r<Uint8Array>,
  timezone: "UTC",
  nowMs: number,
): AdmissionResult {
  if (!Number.isSafeInteger(nowMs) || nowMs < 0)
    throw new RangeError("Invalid server time");
  if (timezone !== "UTC") return "invalid_payload";
  const decoded = decodeStagingBody(suppliedBytes, binding);
  if (decoded === null) return "invalid_payload";
  return db
    .transaction((): AdmissionResult => {
      if (
        !activeReservation(db, identity) ||
        binding.workerFence !== identity.workerFence
      ) {
        return "reservation_unavailable";
      }
      if (
        binding.leaseId !== lease.leaseId ||
        binding.leaseGeneration !== lease.generation ||
        binding.chat.network !== lease.chat.network ||
        binding.chat.accountId !== lease.chat.accountId ||
        (binding.chat.realmId ?? "") !== (lease.chat.realmId ?? "") ||
        binding.chat.conversationId !== lease.chat.conversationId ||
        !currentLease(db, identity, lease, nowMs)
      ) {
        return "stale_lease";
      }
      const previous = db
        .query<
          {
            network: string;
            account_id: string;
            realm_id: string;
            conversation_id: string;
            worker_fence: number;
            lease_id: string;
            generation: number;
            declared_bytes: number;
          },
          [string, string]
        >(
          `SELECT network, account_id, realm_id, conversation_id, worker_fence,
                  lease_id, generation, declared_bytes FROM admitted_batches
           WHERE tenant_id = ? AND batch_id = ?`,
        )
        .get(identity.tenantId, binding.batchId);
      if (previous !== null) {
        if (
          previous.network !== binding.chat.network ||
          previous.account_id !== binding.chat.accountId ||
          previous.realm_id !== (binding.chat.realmId ?? "") ||
          previous.conversation_id !== binding.chat.conversationId ||
          previous.worker_fence !== binding.workerFence ||
          previous.lease_id !== binding.leaseId ||
          previous.generation !== binding.leaseGeneration ||
          previous.declared_bytes !== binding.declaredBytes
        ) {
          return "batch_conflict";
        }
        const payload = db
          .query<
            {
              connection_id: string;
              connection_generation: string;
              raw_body: Uint8Array;
              byte_length: number;
              observation_count: number;
            },
            [string, string]
          >(
            `SELECT connection_id, connection_generation, raw_body, byte_length, observation_count
             FROM staged_batch_payloads WHERE tenant_id = ? AND batch_id = ?`,
          )
          .get(identity.tenantId, binding.batchId);
        if (payload === null) return "reupload_required";
        if (
          payload.connection_id !== binding.connectionId ||
          payload.connection_generation !== binding.connectionGeneration ||
          payload.byte_length !== decoded.bytes.byteLength ||
          payload.observation_count !== decoded.observationCount ||
          !Buffer.from(payload.raw_body).equals(Buffer.from(decoded.bytes))
        ) {
          return "batch_conflict";
        }
        const rows = db
          .query<
            {
              chunk_index: number;
              partition_day: string | null;
              day_basis: string;
              timezone: string;
              first_index: number;
              observation_count: number;
              observed_bytes: number;
              state: string;
            },
            [string, string]
          >(
            `SELECT chunk_index, partition_day, day_basis, timezone, first_index,
                    observation_count, observed_bytes, state
             FROM staged_batch_manifests WHERE tenant_id = ? AND batch_id = ?
             ORDER BY chunk_index`,
          )
          .all(identity.tenantId, binding.batchId);
        if (
          rows.length !== decoded.manifests.length ||
          rows.some((row: r<(typeof rows)[number]>, index: number) => {
            const expected = decoded.manifests[index];
            return (
              expected === undefined ||
              row.chunk_index !== expected.chunkIndex ||
              row.partition_day !== expected.partitionDay ||
              row.day_basis !== expected.dayBasis ||
              row.timezone !== expected.timezone ||
              row.first_index !== expected.firstIndex ||
              row.observation_count !== expected.observationCount ||
              row.observed_bytes !== expected.observedBytes ||
              row.state !== "awaiting_normalization"
            );
          })
        ) {
          return "reupload_required";
        }
        return "duplicate";
      }

      const capacity = db
        .query<
          {
            batch_count: number;
            total_bytes: number;
          },
          []
        >(
          `SELECT count(*) AS batch_count,
                  coalesce(sum(byte_length), 0) AS total_bytes
           FROM staged_batch_payloads`,
        )
        .get();
      if (
        capacity === null ||
        capacity.batch_count >= MAX_STAGED_BATCHES ||
        capacity.total_bytes + decoded.bytes.byteLength > MAX_STAGED_BYTES
      ) {
        return "capacity_exhausted";
      }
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
        binding.batchId,
        binding.chat.network,
        binding.chat.accountId,
        binding.chat.realmId ?? "",
        binding.chat.conversationId,
        binding.workerFence,
        binding.leaseId,
        binding.leaseGeneration,
        binding.declaredBytes,
      );
      db.query<
        unknown,
        [string, string, string, string, Uint8Array, number, number]
      >(
        `INSERT INTO staged_batch_payloads
         (tenant_id, batch_id, connection_id, connection_generation, raw_body, byte_length, observation_count)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        identity.tenantId,
        binding.batchId,
        binding.connectionId,
        binding.connectionGeneration,
        decoded.bytes,
        decoded.bytes.byteLength,
        decoded.observationCount,
      );
      const insertManifest = db.query<
        unknown,
        [
          string,
          string,
          number,
          string | null,
          string,
          string,
          number,
          number,
          number,
          string,
        ]
      >(
        `INSERT INTO staged_batch_manifests
         (tenant_id, batch_id, chunk_index, partition_day, day_basis, timezone, first_index,
          observation_count, observed_bytes, state)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const manifest of decoded.manifests) {
        insertManifest.run(
          identity.tenantId,
          binding.batchId,
          manifest.chunkIndex,
          manifest.partitionDay,
          manifest.dayBasis,
          manifest.timezone,
          manifest.firstIndex,
          manifest.observationCount,
          manifest.observedBytes,
          "awaiting_normalization",
        );
      }
      return "admitted";
    })
    .immediate();
}

export function acceptsMemoryContextReply(
  db: wr<Database>,
  identity: r<AuthenticatedDevice>,
  lease: r<ChatLease>,
  nowMs: number,
): boolean {
  if (!Number.isSafeInteger(nowMs) || nowMs < 0)
    throw new RangeError("Invalid server time");
  return db
    .transaction(
      (): boolean =>
        activeReservation(db, identity) &&
        currentLease(db, identity, lease, nowMs),
    )
    .immediate();
}

export function hasActiveWorkerFence(
  db: r<Database>,
  identity: r<AuthenticatedDevice>,
): boolean {
  return activeReservation(db, identity);
}

export function isAdmittedBatchAtActiveFence(
  db: r<Database>,
  identity: r<AuthenticatedDevice>,
  batchId: string,
): boolean {
  if (!activeReservation(db, identity)) return false;
  return (
    db
      .query<{ batch_id: string }, [string, string, number]>(
        `SELECT batch.batch_id FROM admitted_batches AS batch
         JOIN staged_batch_payloads AS payload
           ON payload.tenant_id = batch.tenant_id AND payload.batch_id = batch.batch_id
         WHERE batch.tenant_id = ? AND batch.batch_id = ? AND batch.worker_fence = ?
           AND EXISTS (
             SELECT 1 FROM staged_batch_manifests AS manifest
             WHERE manifest.tenant_id = batch.tenant_id
               AND manifest.batch_id = batch.batch_id
           )`,
      )
      .get(identity.tenantId, batchId, identity.workerFence) !== null
  );
}

export function terminalReset(
  db: wr<Database>,
  identity: r<AuthenticatedDevice>,
): boolean {
  return db
    .transaction((): boolean => {
      const change = db
        .query<unknown, [string, number]>(
          "UPDATE scratch_reservation SET state = 'terminal' WHERE id = 1 AND tenant_id = ? AND worker_fence = ? AND state = 'active'",
        )
        .run(identity.tenantId, identity.workerFence);
      if (change.changes !== 1) return false;
      db.exec("DELETE FROM admitted_batches; DELETE FROM chat_upload_leases;");
      return true;
    })
    .immediate();
}
