import { expect, test } from "bun:test";

import {
  IngestClientFrame,
  IngestServerFrame,
  StageAdmission,
  StageDeclaration,
} from "../../packages/contracts/src/ingest";
import type { IngestScope } from "../../packages/contracts/src/control";
import { MAX_UPLOAD_BATCH_BYTES } from "../../packages/contracts/src/upload";

const chat = {
  network: "whatsapp",
  accountId: "account-1",
  conversationId: "chat-1",
} as const;

const scope: IngestScope = {
  actorId: "actor-1",
  sessionId: "session-1",
  registrationId: "registration-1",
  sourceLinkId: "source-link-1",
  ownerConnectionId: "owner-connection-1",
  connectionId: "1".repeat(48),
  connectionGeneration: "2".repeat(48),
  linkEpoch: "3".repeat(48),
  groupId: "group-1",
  chat,
  accessRevision: 2,
  ruleRevision: 3,
  assignmentId: "assignment-1",
  assignmentEpoch: 4,
};

const declaration = {
  version: 1,
  kind: "declare",
  operationId: "operation-1",
  batchId: "batch-1",
  leaseId: "lease-1",
  leaseGeneration: 5,
  scopeId: "1",
  windowId: "2",
  windowAfter: "0",
  windowThrough: "10",
  windowIdentityDigest: "a".repeat(64),
  subsetAfter: "0",
  subsetThrough: "10",
  encoderVersion: 1,
  bodySha256: "b".repeat(64),
  bodyBytes: MAX_UPLOAD_BATCH_BYTES,
  observationCount: 100,
};

const grant = {
  scope,
  resource: {
    slotId: "slot-1",
    workerId: "worker-1",
    machineId: "machine-1",
    volumeId: "volume-1",
    resourceGeneration: 6,
  },
  reservationId: "reservation-1",
  reservationUntil: "2026-10-02T01:00:00Z",
  workerFence: 7,
  grantId: "grant-1",
  socketId: "socket-1",
  socketUntil: "2026-10-02T00:30:00Z",
};

test("stage declaration strictly bounds the immutable body metadata", () => {
  expect(StageDeclaration.allows(declaration)).toBe(true);
  expect(
    StageDeclaration.allows({
      ...declaration,
      bodyBytes: MAX_UPLOAD_BATCH_BYTES + 1,
    }),
  ).toBe(false);
  expect(StageDeclaration.allows({ ...declaration, bodyBytes: 0 })).toBe(false);
  expect(StageDeclaration.allows({ ...declaration, observationCount: 0 })).toBe(
    false,
  );
  expect(
    StageDeclaration.allows({ ...declaration, observationCount: 101 }),
  ).toBe(false);
  expect(StageDeclaration.allows({ ...declaration, scopeId: "0" })).toBe(false);
  expect(StageDeclaration.allows({ ...declaration, windowId: "01" })).toBe(
    false,
  );
  expect(StageDeclaration.allows({ ...declaration, windowAfter: "00" })).toBe(
    false,
  );
  expect(StageDeclaration.allows({ ...declaration, windowAfter: "1\n" })).toBe(
    false,
  );
  expect(StageDeclaration.allows({ ...declaration, subsetAfter: "1\n" })).toBe(
    false,
  );
  expect(
    StageDeclaration.allows({
      ...declaration,
      windowIdentityDigest: `${"a".repeat(63)}\n`,
    }),
  ).toBe(false);
  expect(
    StageDeclaration.allows({ ...declaration, bodySha256: "A".repeat(64) }),
  ).toBe(false);
  expect(StageDeclaration.allows({ ...declaration, tenantId: "forged" })).toBe(
    false,
  );
});

test("stage admission binds the trusted socket grant and finite lifetime", () => {
  const admission = {
    claimId: "claim-1",
    grant,
    declaration,
    remainingMs: 5000,
  };
  expect(StageAdmission.allows(admission)).toBe(true);
  expect(StageAdmission.allows({ ...admission, remainingMs: 0 })).toBe(false);
  expect(StageAdmission.allows({ ...admission, remainingMs: 5001 })).toBe(
    false,
  );
  expect(
    StageAdmission.allows({
      ...admission,
      grant: { ...grant, scope: { ...scope, actorId: "other-actor" } },
    }),
  ).toBe(true);
  expect(StageAdmission.allows({ ...admission, unexpected: true })).toBe(false);
});

test("authenticated WSS client frames cannot assert authority or carry body bytes", () => {
  expect(
    IngestClientFrame.allows({ kind: "lease", operationId: "operation-1" }),
  ).toBe(true);
  expect(IngestClientFrame.allows(declaration)).toBe(true);
  expect(
    IngestClientFrame.allows({
      kind: "release",
      leaseId: "lease-1",
      leaseGeneration: 5,
    }),
  ).toBe(true);
  expect(
    IngestClientFrame.allows({
      ...declaration,
      actorId: "forged",
    }),
  ).toBe(false);
  expect(
    IngestClientFrame.allows({ kind: "body", body: "raw observations" }),
  ).toBe(false);
});

test("staging socket accepts temporary received only, never committed", () => {
  const connected = { kind: "connected", grant };
  expect(IngestServerFrame.allows(connected)).toBe(true);
  expect(
    IngestServerFrame.allows({
      kind: "ready_for_body",
      admission: {
        claimId: "claim-1",
        grant,
        declaration,
        remainingMs: 1,
      },
    }),
  ).toBe(true);
  expect(
    IngestServerFrame.allows({
      kind: "received",
      batchId: "batch-1",
      workerFence: 7,
      reservationUntil: "2026-10-02T01:00:00Z",
    }),
  ).toBe(true);
  expect(
    IngestServerFrame.allows({
      kind: "committed",
      batchId: "batch-1",
      receiptId: "receipt-1",
    }),
  ).toBe(false);
  expect(
    IngestServerFrame.allows({
      kind: "received",
      batchId: "batch-1",
      workerFence: 7,
      reservationUntil: "2026-10-02T01:00:00Z",
      committedAt: "2026-10-02T00:01:00Z",
    }),
  ).toBe(false);
});
