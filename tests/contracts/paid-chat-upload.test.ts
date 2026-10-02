import { expect, test } from "bun:test";

import {
  LocalPaidPreparationScope,
  LocalPaidUploadReady,
  LocalPaidUploadRecord,
  LocalPaidUploadResult,
  MAX_LOCAL_TEXT_LENGTH,
} from "../../packages/contracts/src/connector";
import { LocalRecentSequence } from "../../packages/contracts/src/connector";
import { MAX_UPLOAD_BATCH_BYTES } from "../../packages/contracts/src/upload";

const chat = {
  network: "whatsapp",
  accountId: "account-1",
  conversationId: "chat-1",
};

const scope = {
  version: 1,
  controlOrigin: "https://control.example.test",
  actorId: "actor-1",
  installationId: "installation-1",
  registrationId: "registration-1",
  sourceLinkId: "source-link-1",
  ownerConnectionId: "owner-connection-1",
  connectionId: "1".repeat(48),
  network: "whatsapp",
  accountId: "account-1",
  linkEpoch: "2".repeat(48),
  groupId: "group-1",
  portalId: "portal-1",
  accessRevision: 2,
  ruleRevision: 3,
  selectionMode: "explicit",
  assignmentId: "assignment-1",
  assignmentEpoch: 4,
} as const;

const resultEnvelope = {
  version: 1,
  connectionId: "1".repeat(48),
  generation: "3".repeat(48),
  scope,
  scopeId: "1",
  windowId: "2",
  windowAfter: "0",
  windowThrough: "10",
  windowIdentityDigest: "a".repeat(64),
  subsetAfter: "0",
  pending: 10,
  deferred: 0,
};

const ready = {
  ...resultEnvelope,
  kind: "ready",
  subsetThrough: "10",
  encoderVersion: 1,
  batchId: "batch-1",
  bodyJson: '{"version":2}',
  bodySha256: "b".repeat(64),
  bodyBytes: 14,
  observationCount: 10,
};

const attemptsExhausted = {
  version: 1,
  connectionId: "1".repeat(48),
  generation: "3".repeat(48),
  scope,
  scopeId: "1",
  windowId: "2",
  windowAfter: "0",
  windowThrough: "10",
  windowIdentityDigest: "a".repeat(64),
  subsetAfter: "0",
  kind: "attempts_exhausted",
} as const;

test("paid preparation scope carries exact account, group and assignment identity", () => {
  expect(LocalPaidPreparationScope.allows(scope)).toBe(true);
  expect(LocalPaidPreparationScope.allows({ ...scope, actorId: "" })).toBe(
    false,
  );
  expect(
    LocalPaidPreparationScope.allows({ ...scope, selectionMode: "all_chats" }),
  ).toBe(false);
  expect(
    LocalPaidPreparationScope.allows({ ...scope, tenantId: "forged" }),
  ).toBe(false);
});

test("native paid upload envelope validates bounded body and window metadata", () => {
  expect(LocalPaidUploadReady.allows(ready)).toBe(true);
  expect(LocalRecentSequence.allows("9223372036854775807")).toBe(true);
  expect(LocalRecentSequence.allows("9223372036854775808")).toBe(false);
  expect(LocalPaidUploadReady.allows({ ...ready, bodyBytes: 0 })).toBe(false);
  expect(
    LocalPaidUploadReady.allows({
      ...ready,
      bodyBytes: MAX_UPLOAD_BATCH_BYTES + 1,
    }),
  ).toBe(false);
  expect(
    LocalPaidUploadReady.allows({
      ...ready,
      bodyJson: "x".repeat(MAX_UPLOAD_BATCH_BYTES + 1),
    }),
  ).toBe(false);
  expect(LocalPaidUploadReady.allows({ ...ready, observationCount: 0 })).toBe(
    false,
  );
  expect(LocalPaidUploadReady.allows({ ...ready, observationCount: 101 })).toBe(
    false,
  );
  expect(LocalPaidUploadReady.allows({ ...ready, scopeId: "0" })).toBe(false);
  expect(LocalPaidUploadReady.allows({ ...ready, subsetAfter: "00" })).toBe(
    false,
  );
  expect(
    LocalPaidUploadReady.allows({
      ...ready,
      bodySha256: `${"b".repeat(63)}\n`,
    }),
  ).toBe(false);
  expect(LocalPaidUploadReady.allows({ ...ready, rawText: "private" })).toBe(
    false,
  );
});

test("local paid upload outcomes retain pending obligations without committed state", () => {
  expect(LocalPaidUploadResult.allows(ready)).toBe(true);
  expect(
    LocalPaidUploadResult.allows({ ...resultEnvelope, kind: "empty" }),
  ).toBe(true);
  expect(
    LocalPaidUploadResult.allows({
      ...resultEnvelope,
      kind: "unreplayable",
      batchId: "batch-1",
      bodySha256: "b".repeat(64),
      reason: "source_changed",
    }),
  ).toBe(true);
  expect(
    LocalPaidUploadResult.allows({ ...resultEnvelope, kind: "committed" }),
  ).toBe(false);
  expect(
    LocalPaidUploadResult.allows({ ...resultEnvelope, kind: "ready" }),
  ).toBe(false);
  expect(LocalPaidUploadRecord.allows({ kind: "received" })).toBe(true);
  expect(LocalPaidUploadRecord.allows({ kind: "unreplayable" })).toBe(true);
  expect(LocalPaidUploadRecord.allows({ kind: "committed" })).toBe(false);
  expect(
    LocalPaidUploadRecord.allows({ kind: "received", batchId: "batch-1" }),
  ).toBe(false);
});

test("attempt exhaustion returns only the exact current identity and cursor", () => {
  expect(LocalPaidUploadResult.assert(attemptsExhausted)).toEqual(
    attemptsExhausted,
  );
  for (const name of [
    "pending",
    "deferred",
    "batchId",
    "bodySha256",
    "bodyBytes",
    "bodyJson",
    "subsetThrough",
    "encoderVersion",
    "observationCount",
    "reason",
  ]) {
    expect(
      LocalPaidUploadResult.allows({ ...attemptsExhausted, [name]: 0 }),
    ).toBe(false);
  }
  for (const [name, value] of [
    ["scopeId", "0"],
    ["windowId", "0"],
    ["windowThrough", "0"],
    ["scopeId", null],
    ["windowId", null],
    ["windowAfter", null],
    ["windowThrough", null],
    ["subsetAfter", null],
  ] as const) {
    expect(
      LocalPaidUploadResult.allows({ ...attemptsExhausted, [name]: value }),
    ).toBe(false);
  }
  expect(LocalPaidUploadResult.allows(attemptsExhausted)).toBe(true);
});

test("source text bounds remain finite at the native boundary", () => {
  expect(MAX_LOCAL_TEXT_LENGTH).toBe(32_000);
});
