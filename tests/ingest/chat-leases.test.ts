import { afterEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { UploadBinding } from "@telephone/contracts/ingest";
import type { CanonicalChatRef } from "@telephone/contracts/source";

import {
  acceptsMemoryContextReply,
  acquireChatLease,
  admitStagedBatch,
  hasActiveWorkerFence,
  isAdmittedBatchAtActiveFence,
  releaseChatLease,
  renewChatLease,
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
const otherDevice: AuthenticatedDevice = {
  ...identity,
  deviceId: "phone-b",
  sessionId: "session-b",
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

function scratch(): Database {
  const db = openScratchDatabase(
    ":memory:",
    identity.tenantId,
    identity.workerFence,
  );
  openDatabases.push(db);
  return db;
}

function granted(
  db: r<Database>,
  holder: r<AuthenticatedDevice> = identity,
  target: r<CanonicalChatRef> = chat,
  nowMs = 100,
): ChatLease {
  const result = acquireChatLease(db, holder, target, nowMs, 50);
  if (result.kind !== "acquired") throw new Error(`Lease was ${result.kind}`);
  return result.lease;
}

interface StagedBatch {
  binding: UploadBinding;
  body: Uint8Array;
}

function encodeBody(
  target: r<CanonicalChatRef>,
  text = "synthetic text",
  observationId = "observation-a",
  connectionGeneration = "connection-generation-a",
  connectionId = "alias-a",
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
          eventId: observationId,
          source: {
            chat: target,
            messageId: "message-a",
          },
          senderId: "sender-a",
          sourceTimestamp: "2026-09-29T00:00:00.000Z",
          originalMessageAt: null,
          observedAt: "2026-09-29T00:00:01.000Z",
          text,
        },
      ],
    }),
  );
}

function batch(
  lease: r<ChatLease>,
  batchId = "batch-a",
  connectionId = "alias-a",
  body: r<Uint8Array> | undefined = undefined,
  connectionGeneration = "connection-generation-a",
): StagedBatch {
  const bodyBytes =
    body ??
    encodeBody(
      lease.chat,
      "synthetic text",
      "observation-a",
      connectionGeneration,
      connectionId,
    );
  return {
    binding: {
      batchId,
      connectionId,
      connectionGeneration,
      chat: lease.chat,
      leaseId: lease.leaseId,
      leaseGeneration: lease.generation,
      workerFence: identity.workerFence,
      declaredBytes: bodyBytes.byteLength,
    },
    body: bodyBytes,
  };
}

function admit(
  db: r<Database>,
  holder: r<AuthenticatedDevice>,
  lease: r<ChatLease>,
  staged: r<StagedBatch>,
  nowMs: number,
): ReturnType<typeof admitStagedBatch> {
  return admitStagedBatch(
    db,
    holder,
    lease,
    staged.binding,
    staged.body,
    "UTC",
    nowMs,
  );
}

describe("scratch chat upload leases", () => {
  test("one canonical chat has one holder across aliases; another chat can be held elsewhere", () => {
    const db = scratch();
    const lease = granted(db);
    expect(acquireChatLease(db, otherDevice, { ...chat }, 110, 50).kind).toBe(
      "chat_upload_locked",
    );
    const secondChat = { ...chat, conversationId: "chat-b" };
    expect(acquireChatLease(db, otherDevice, secondChat, 110, 50).kind).toBe(
      "acquired",
    );
    expect(
      admit(
        db,
        identity,
        lease,
        batch(lease, "batch-a", "alias-group-one"),
        120,
      ),
    ).toBe("admitted");
    expect(
      admit(
        db,
        identity,
        lease,
        batch(lease, "batch-b", "alias-group-two"),
        120,
      ),
    ).toBe("admitted");
    expect(
      db
        .query<{ count: number }, []>(
          "SELECT count(*) AS count FROM chat_upload_leases",
        )
        .get()?.count,
    ).toBe(2);
  });

  test("expiry, reacquisition, stale renewal and stale context reject the former holder", () => {
    const db = scratch();
    const old = granted(db);
    expect(renewChatLease(db, identity, old, 150, 50)).toBe(false);
    const next = granted(db, otherDevice, chat, 150);
    expect(next.generation).toBe(old.generation + 1);
    expect(next.leaseId).not.toBe(old.leaseId);
    expect(admit(db, identity, old, batch(old), 151)).toBe("stale_lease");
    expect(acceptsMemoryContextReply(db, identity, old, 151)).toBe(false);
    expect(acceptsMemoryContextReply(db, otherDevice, next, 151)).toBe(true);
    expect(renewChatLease(db, identity, old, 151, 50)).toBe(false);
    expect(releaseChatLease(db, identity, old, 151)).toBe(false);
    expect(hasActiveWorkerFence(db, identity)).toBe(true);
  });

  test("renewal only extends expiry and release allows a new generation", () => {
    const db = scratch();
    const old = granted(db);
    expect(renewChatLease(db, identity, old, 110, 100)).toBe(true);
    expect(renewChatLease(db, identity, old, 120, 10)).toBe(true);
    expect(acquireChatLease(db, otherDevice, chat, 200, 50).kind).toBe(
      "chat_upload_locked",
    );
    expect(releaseChatLease(db, identity, old, 200)).toBe(true);
    const next = granted(db, otherDevice, chat, 200);
    expect(next.generation).toBe(old.generation + 1);
    expect(admit(db, identity, old, batch(old), 201)).toBe("stale_lease");
  });

  test("wrong tenant, session and worker fence cannot renew, admit or reset", () => {
    const db = scratch();
    const lease = granted(db);
    const wrongTenant = { ...identity, tenantId: "owner-b" };
    const wrongSession = { ...identity, sessionId: "other-session" };
    const wrongFence = { ...identity, workerFence: 8 };
    expect(acquireChatLease(db, wrongTenant, chat, 110, 50).kind).toBe(
      "reservation_unavailable",
    );
    expect(renewChatLease(db, wrongSession, lease, 110, 50)).toBe(false);
    expect(admit(db, wrongSession, lease, batch(lease), 110)).toBe(
      "stale_lease",
    );
    expect(admit(db, wrongTenant, lease, batch(lease), 110)).toBe(
      "reservation_unavailable",
    );
    expect(admit(db, wrongFence, lease, batch(lease), 110)).toBe(
      "reservation_unavailable",
    );
    expect(terminalReset(db, wrongTenant)).toBe(false);
    expect(terminalReset(db, wrongFence)).toBe(false);
    expect(acceptsMemoryContextReply(db, identity, lease, 110)).toBe(true);
  });

  test("admission is idempotent only for the same binding and loses authority at expiry", () => {
    const db = scratch();
    const lease = granted(db);
    const original = batch(lease);
    expect(admit(db, identity, lease, original, 120)).toBe("admitted");
    expect(
      isAdmittedBatchAtActiveFence(db, identity, original.binding.batchId),
    ).toBe(true);
    expect(admit(db, identity, lease, original, 121)).toBe("duplicate");
    const otherConnectionGeneration = "connection-generation-b";
    expect(
      admit(
        db,
        identity,
        lease,
        batch(
          lease,
          original.binding.batchId,
          original.binding.connectionId,
          encodeBody(
            lease.chat,
            "synthetic text",
            "observation-a",
            otherConnectionGeneration,
            original.binding.connectionId,
          ),
          otherConnectionGeneration,
        ),
        121,
      ),
    ).toBe("batch_conflict");
    expect(
      admit(
        db,
        identity,
        lease,
        batch(
          lease,
          original.binding.batchId,
          original.binding.connectionId,
          encodeBody(lease.chat, "synthetic texu"),
        ),
        121,
      ),
    ).toBe("batch_conflict");
    expect(admit(db, identity, lease, batch(lease, "batch-late"), 150)).toBe(
      "stale_lease",
    );
    expect(
      isAdmittedBatchAtActiveFence(db, identity, original.binding.batchId),
    ).toBe(true);
    expect(
      isAdmittedBatchAtActiveFence(
        db,
        { ...identity, workerFence: 8 },
        original.binding.batchId,
      ),
    ).toBe(false);
    expect(
      db
        .query<{ count: number }, []>(
          "SELECT count(*) AS count FROM admitted_batches",
        )
        .get()?.count,
    ).toBe(1);
    expect(hasActiveWorkerFence(db, identity)).toBe(true);
  });

  test("terminal reset removes admission state and rejects every old token", () => {
    const db = scratch();
    const lease = granted(db);
    expect(admit(db, identity, lease, batch(lease), 120)).toBe("admitted");
    expect(terminalReset(db, identity)).toBe(true);
    expect(isAdmittedBatchAtActiveFence(db, identity, "batch-a")).toBe(false);
    expect(terminalReset(db, identity)).toBe(false);
    expect(acceptsMemoryContextReply(db, identity, lease, 120)).toBe(false);
    expect(admit(db, identity, lease, batch(lease, "late"), 120)).toBe(
      "reservation_unavailable",
    );
    expect(hasActiveWorkerFence(db, identity)).toBe(false);
    expect(
      db
        .query<{ count: number }, []>(
          "SELECT count(*) AS count FROM admitted_batches",
        )
        .get()?.count,
    ).toBe(0);
  });

  test("two separate processes contending on one file yield one holder", async () => {
    const dir = mkdtempSync(join(tmpdir(), "telephone-lease-"));
    tempDirs.push(dir);
    const path = join(dir, "scratch.sqlite");
    const db = openScratchDatabase(
      path,
      identity.tenantId,
      identity.workerFence,
    );
    db.close();
    const contender = join(import.meta.dir, "lease-contender.ts");
    const startAt = String(Date.now() + 500);
    const children = ["phone-a", "phone-b"].map((deviceId) => {
      const resultPath = join(dir, `${deviceId}.result`);
      return {
        deviceId,
        resultPath,
        child: Bun.spawn(
          [process.execPath, contender, path, deviceId, startAt, resultPath],
          {
            stdout: "ignore",
            stderr: "pipe",
          },
        ),
      };
    });
    const outcomes = await Promise.all(
      children.map(
        async ({ child, resultPath }: r<(typeof children)[number]>) => {
          const [exit, stderr] = await Promise.all([
            child.exited,
            new Response(child.stderr).text(),
          ]);
          expect(stderr).toBe("");
          expect(exit).toBe(0);
          if (exit !== 0) throw new Error(`Lease contender exited ${exit}`);
          return readFileSync(resultPath, "utf8");
        },
      ),
    );
    expect(outcomes.sort()).toEqual(["acquired", "chat_upload_locked"]);
    const verify = new Database(path);
    expect(
      verify
        .query<{ count: number }, []>(
          "SELECT count(*) AS count FROM chat_upload_leases",
        )
        .get()?.count,
    ).toBe(1);
    verify.close();
  });
});
