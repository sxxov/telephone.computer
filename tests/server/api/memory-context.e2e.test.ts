import { MEMORY_CONTEXT_K } from "@server/api/limits";
import { createCapability } from "@server/common/jobs/capability";
import { EMBEDDING_DIMS } from "@server/common/llm/tasks";
import { expect, test } from "bun:test";
import {
  assigned,
  assignedWindow,
  capability,
  post,
  query,
  startApi,
  workerClient,
} from "../../support/memory-context-api";
import { memoryContentOf } from "../../support/memory-seed";
import {
  citationOf,
  exactRanking,
  isotropicEmbeddings,
  openFileTenants,
  ownerMemories,
  seedOwnerMemories,
  speakerOf,
} from "../../support/owner-memories";

const OTHER_CHAT = "f".repeat(64);

test("memory context searches only the job's chat in its owner's tenant, under its capability and lease", async () => {
  const api = await startApi();
  try {
    const own = await assignedWindow(api, 0, "memory-context");
    // Another owner's job on the same conversation: the same chat key, another tenant.
    const other = await assignedWindow(api, 1, "memory-context");
    const embed = isotropicEmbeddings(EMBEDDING_DIMS, 5);
    const memories = ownerMemories(40, [own.chatKey, OTHER_CHAT], embed);
    const tenants = await openFileTenants(api.tenantsRoot, EMBEDDING_DIMS);
    try {
      await tenants.write(own.tenantId, (_db, client) =>
        seedOwnerMemories(client, memories, EMBEDDING_DIMS),
      );
    } finally {
      await tenants.close();
    }
    const token = capability(api, own);
    const worker = workerClient(api, own.jobId, token);
    expect((await worker.claim(new AbortController().signal)).kind).toBe(
      "claimed",
    );
    const vector = embed(1000);
    const signal = new AbortController().signal;
    const found = await worker.memoryContext(1, query(vector), signal);
    const inChat = memories.filter((memory) => memory.chatKey === own.chatKey);
    expect(found).toMatchObject({
      kind: "found",
      coverage: { method: "exact", candidates: 20 },
    });
    if (found.kind !== "found") throw new Error("Expected memories");
    expect(found.memories.map((memory) => memory.id)).toEqual(
      exactRanking(inChat, vector, MEMORY_CONTEXT_K),
    );
    const first = found.memories[0]!;
    expect(first).toEqual({
      id: first.id,
      text: memoryContentOf(first.id),
      speakerRef: speakerOf(first.id),
      subjectRef: null,
      sourceStartAt: "2026-10-01T00:00:00.000Z",
      sourceEndAt: "2026-10-01T00:01:00.000Z",
      score: expect.any(Number),
      citations: [citationOf(first.id)],
      calendar: [],
    });
    // The other owner's job sees its own tenant only: the same chat there holds nothing.
    const otherToken = capability(api, other);
    const otherWorker = workerClient(api, other.jobId, otherToken);
    expect((await otherWorker.claim(signal)).kind).toBe("claimed");
    expect(await otherWorker.memoryContext(1, query(vector), signal)).toEqual({
      kind: "found",
      memories: [],
      coverage: { method: "exact", candidates: 0 },
    });
    const body = { leaseGeneration: 1, vector: query(vector) };
    // A valid capability for another job (and tenant) is authenticated but not authorized here.
    expect(await post(api, own.jobId, otherToken, body)).toEqual({
      status: 403,
      body: { kind: "not_authorized" },
    });
    expect(await post(api, own.jobId, "machine.1.bad", body)).toEqual({
      status: 401,
      body: { kind: "unauthorized" },
    });
    const forged = createCapability("f".repeat(32), api.clock).mint({
      jobId: own.jobId,
      machineId: own.machineId,
      expiresAt: api.clock.now() + 1000,
    });
    expect((await post(api, own.jobId, forged, body)).status).toBe(401);
    const expiring = capability(api, own, 10);
    api.clock.advance(20);
    expect((await post(api, own.jobId, expiring, body)).status).toBe(401);
    // The request has no text field, and a vector of another model is refused.
    for (const refused of [
      { ...body, text: "what did we agree" },
      { ...body, vector: query(vector, "another-model") },
    ])
      expect(await post(api, own.jobId, token, refused)).toEqual({
        status: 400,
        body: { kind: "invalid_request" },
      });
    // A lease this caller does not hold is lost: a stale generation, another machine, an ended job.
    expect(await worker.memoryContext(2, query(vector), signal)).toEqual({
      kind: "lost",
    });
    const elsewhere = capability(api, { ...own, machineId: "another-machine" });
    expect(await post(api, own.jobId, elsewhere, body)).toEqual({
      status: 409,
      body: { kind: "lost" },
    });
    expect((await worker.complete(1, {}, signal)).kind).toBe("ok");
    expect(await worker.memoryContext(1, query(vector), signal)).toEqual({
      kind: "lost",
    });
  } finally {
    await api.cleanup();
  }
}, 60_000);

test("a job that processes none of its owner's chats may not search one", async () => {
  const api = await startApi();
  try {
    // A suggestion job reads other members' memories through group search, never an owner's chat.
    const enqueued = await api.jobs.enqueue(
      {
        kind: "suggest",
        idempotencyKey: "memory-context-suggest",
        priority: 0,
        payload: {
          tenantId: api.tenantId,
          chatKey: "f".repeat(64),
          groupId: api.groupId,
          targetKey: "e".repeat(64),
          sourceMessageId: "message-1",
          accessEpoch: 0,
          requestingDeviceId: "device-1",
        },
      },
      new AbortController().signal,
    );
    if (enqueued.kind !== "enqueued") throw new Error("Job not enqueued");
    const job = await assigned(api, enqueued.jobId);
    const worker = workerClient(api, job.jobId, capability(api, job));
    const signal = new AbortController().signal;
    expect((await worker.claim(signal)).kind).toBe("claimed");
    const vector = isotropicEmbeddings(EMBEDDING_DIMS, 9)(0);
    expect(await worker.memoryContext(1, query(vector), signal)).toEqual({
      kind: "not_authorized",
    });
  } finally {
    await api.cleanup();
  }
}, 60_000);
