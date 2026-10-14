import { ChatKey } from "@common/contracts/primitives";
import {
  JOB_CLASSES,
  JobKind,
  JobToken,
  createKindRegistry,
} from "@server/common/jobs/kinds";
import { type } from "arktype";
import { expect, test } from "bun:test";
import { makeJobRegistry } from "../../../support/job-fixture";

const digest = "a".repeat(64);
const payloads = {
  send_email: {
    template: "verify_email",
    to: "owner@example.test",
    url: "https://example.test/verify",
  },
  provision_tenant: { tenantId: "tenant-1" },
  migrate_tenant: { tenantId: "tenant-1", targetVersion: 2 },
  apply_outbox: { tenantId: "tenant-1" },
  source_delete: {
    tenantId: "tenant-1",
    chatKey: digest,
    sourceMessageId: "source opaque id",
    change: "delete_part",
    revision: "revision opaque id",
    digest,
  },
  embed_backfill: {
    tenantId: "tenant-1",
    model: "embedding-1",
  },
  window: {
    tenantId: "tenant-1",
    chatKey: digest,
    fromSeq: 0,
    throughSeq: 10,
    messageCount: 11,
    digest,
    uploadLockGeneration: 0,
  },
  history: {
    tenantId: "tenant-1",
    chatKey: digest,
    historyRunId: "run-1",
    fromWindow: 2,
    throughWindow: 65,
    uploadLockGeneration: 0,
  },
  source_change: {
    tenantId: "tenant-1",
    chatKey: digest,
    sourceMessageId: "source opaque id",
    revision: "revision opaque id",
    revisionOrder: 2,
    fromSeq: 1,
    throughSeq: 501,
    messageCount: 101,
    digest,
    uploadLockGeneration: 1,
  },
  suggest: {
    tenantId: "tenant-1",
    chatKey: digest,
    groupId: "group-1",
    targetKey: digest,
    sourceMessageId: "message-1",
    accessEpoch: 3,
    requestingDeviceId: "device-1",
  },
  refine: {
    tenantId: "tenant-1",
    chatKey: digest,
    groupId: "group-1",
    targetKey: digest,
    sourceMessageId: "message-1",
    draftRevision: 0,
    requestingDeviceId: "device-1",
  },
} as const;
const registry = makeJobRegistry();
function definition(kind: JobKind) {
  const entry = registry.get(kind);
  if (entry === undefined)
    throw new Error("Registry is missing a required kind");
  return entry;
}

for (const [name, payload] of Object.entries(payloads)) {
  const kind = JobKind.assert(name);
  test(`${kind} accepts its exact payload and rejects unrecognized content`, () => {
    expect(definition(kind).payload.assert(payload)).toEqual(payload);
    expect(
      definition(kind).payload({ ...payload, message: "forbidden content" }),
    ).toBeInstanceOf(type.errors);
    expect(definition(kind).class).toBe(JOB_CLASSES[kind]);
    expect(definition(kind).maxAttempts).toBe(3);
    expect(definition(kind).leaseMs).toBe(100);
  });
}

test("all payload string fields carry a bound or a literal constraint", () => {
  const StringNode = type({
    type: "'string'",
    "pattern?": "string",
    "maxLength?": "number",
    "enum?": "unknown[]",
    "const?": "unknown",
  });
  function inspect(value: unknown): number {
    if (value === null || typeof value !== "object") return 0;
    const node = StringNode(value);
    if (!(node instanceof type.errors)) {
      expect(
        node.pattern !== undefined ||
          node.maxLength !== undefined ||
          node.enum !== undefined ||
          node.const !== undefined,
      ).toBe(true);
    }
    return (
      (node instanceof type.errors ? 0 : 1) +
      Object.values(value).reduce<number>(
        (count, child: unknown) => count + inspect(child),
        0,
      )
    );
  }
  for (const name of Object.keys(JOB_CLASSES)) {
    const kind = JobKind.assert(name);
    // JSON Schema cannot express cross-field predicates; retain their structural base.
    const schema = definition(kind).payload.toJsonSchema({
      fallback: { predicate: (context) => context.base },
    });
    expect(inspect(schema)).toBeGreaterThan(0);
  }
});

test("tokens, digests and opaque source revisions retain their exact boundaries", () => {
  for (const token of [
    "",
    "a".repeat(129),
    "unsafe token",
    "valid\n",
    "valid\r",
  ])
    expect(JobToken(token)).toBeInstanceOf(type.errors);
  expect(JobToken.assert("a".repeat(128))).toHaveLength(128);
  for (const key of [digest.toUpperCase(), "a".repeat(63), `${digest}\n`])
    expect(ChatKey(key)).toBeInstanceOf(type.errors);
  expect(ChatKey.assert(digest)).toBe(digest);
  const payload = {
    ...payloads.source_change,
    revision: "r".repeat(256),
    sourceMessageId: "s".repeat(256),
  };
  expect(definition("source_change").payload.assert(payload)).toEqual(payload);
  expect(
    definition("source_change").payload({ ...payload, revision: 1 }),
  ).toBeInstanceOf(type.errors);
  expect(
    definition("source_change").payload({
      ...payload,
      revision: "r".repeat(257),
    }),
  ).toBeInstanceOf(type.errors);
});

test("history ranges and numeric fields reject unsafe, negative and reversed work", () => {
  for (const update of [
    { throughWindow: 66 },
    { throughWindow: 1 },
    { fromWindow: -1 },
    { fromWindow: 1.5 },
    { throughWindow: Number.MAX_SAFE_INTEGER + 1 },
  ])
    expect(
      definition("history").payload({ ...payloads.history, ...update }),
    ).toBeInstanceOf(type.errors);
  expect(
    definition("history").payload({ ...payloads.history, windows: [] }),
  ).toBeInstanceOf(type.errors);
  expect(
    definition("window").payload({ ...payloads.window, fromSeq: 11 }),
  ).toBeInstanceOf(type.errors);
  expect(
    definition("window").payload({
      ...payloads.window,
      messageCount: Number.MAX_SAFE_INTEGER + 1,
    }),
  ).toBeInstanceOf(type.errors);
  expect(
    definition("refine").payload({ ...payloads.refine, draftRevision: -1 }),
  ).toBeInstanceOf(type.errors);
});

test("send_email admits only bounded HTTPS email work", () => {
  for (const update of [
    { to: "invalid" },
    { to: `${"a".repeat(255)}@example.test` },
    { url: "http://example.test/verify" },
    { url: `https://example.test/${"a".repeat(2048)}` },
    { template: "arbitrary" },
  ])
    expect(
      definition("send_email").payload({ ...payloads.send_email, ...update }),
    ).toBeInstanceOf(type.errors);
});

test("progress and summaries reject content and require exact history checkpoints", () => {
  expect(
    definition("apply_outbox").progress.assert({
      processedCount: 1,
      committedCount: 1,
      lastId: "row-1",
      lastRef: "ref-1",
    }),
  ).toEqual({
    processedCount: 1,
    committedCount: 1,
    lastId: "row-1",
    lastRef: "ref-1",
  });
  expect(
    definition("history").progress.assert({
      windowsTotal: 2,
      windowsCommitted: 1,
      messagesProcessed: 10,
      lastWindowRef: "window-1",
    }),
  ).toEqual({
    windowsTotal: 2,
    windowsCommitted: 1,
    messagesProcessed: 10,
    lastWindowRef: "window-1",
  });
  expect(definition("history").progress({})).toBeInstanceOf(type.errors);
  for (const summary of [
    { message: "content" },
    { processedCount: -1 },
    { inputTokens: Number.MAX_SAFE_INTEGER + 1 },
    { errorCode: "bad code" },
    { targetKey: "invalid" },
  ])
    expect(definition("apply_outbox").resultSummary(summary)).toBeInstanceOf(
      type.errors,
    );
  expect(
    definition("apply_outbox").progress({ text: "content" }),
  ).toBeInstanceOf(type.errors);
  expect(
    definition("apply_outbox").resultSummary.assert({
      processedCount: 2,
      committedCount: 1,
      invalidatedCount: 0,
      jobId: "job-1",
      groupId: "group-1",
      tenantId: "tenant-1",
      targetKey: digest,
      errorCode: "retryable",
      inputTokens: 3,
      outputTokens: 4,
    }),
  ).toMatchObject({ processedCount: 2 });
});

test("registry validates the complete policy object once at configuration", () => {
  const policies = Object.fromEntries(
    Object.keys(JOB_CLASSES).map((kind) => [
      kind,
      { maxAttempts: 8, leaseMs: 100 },
    ]),
  );
  expect(createKindRegistry(policies).get("history")?.maxAttempts).toBe(8);
  expect([...registry.keys()]).toEqual(
    JobKind.array().assert(Object.keys(JOB_CLASSES)),
  );
  expect(() => createKindRegistry({})).toThrow();
  expect(() =>
    createKindRegistry({
      ...policies,
      unknown: { maxAttempts: 1, leaseMs: 1 },
    }),
  ).toThrow();
  for (const policy of [
    { maxAttempts: 0, leaseMs: 1 },
    { maxAttempts: 1, leaseMs: -1 },
    { maxAttempts: Number.MAX_SAFE_INTEGER + 1, leaseMs: 1 },
    { maxAttempts: 1, leaseMs: 1, extra: true },
  ])
    expect(() =>
      createKindRegistry({ ...policies, history: policy }),
    ).toThrow();
});

test("provisioning progress accepts only content-free durable receipts", () => {
  const progress = {
    createDispatched: true as const,
    database: {
      id: "db-1",
      name: "t-tenant1",
      hostname: "tenant1.example.test",
      group: "app-group",
    },
    schemaVersion: 1,
  };
  expect(definition("provision_tenant").progress.assert(progress)).toEqual(
    progress,
  );
  for (const invalid of [
    { ...progress, jwt: "synthetic-token" },
    { ...progress, authToken: "synthetic-token" },
    {
      ...progress,
      database: { ...progress.database, token: "synthetic-token" },
    },
    { ...progress, createDispatched: false },
    { database: progress.database },
    { ...progress, schemaVersion: 0 },
  ])
    expect(definition("provision_tenant").progress(invalid)).toBeInstanceOf(
      type.errors,
    );
});
