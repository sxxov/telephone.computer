import { expect, test } from "bun:test";

import {
  CandidateCreation,
  CandidateInspection,
  CandidateVerification,
  IngestLifecycleOperation,
  IngestReplacementCandidate,
  IngestReservationIdentity,
  IngestResourceTuple,
  IngestTerminalReason,
  OldResourceDestruction,
  OldResourceInspection,
  ReplacementFenceResult,
  ReplacementPageResult,
  ReplacementRequestResult,
  ReplacementRunResult,
} from "../../packages/contracts/src/ingest-lifecycle.js";

const oldResource = {
  slotId: "slot-a",
  workerId: "worker-a",
  machineId: "machine-a",
  volumeId: "volume-a",
  resourceGeneration: 2,
} as const;

const newResource = {
  slotId: "slot-a",
  workerId: "worker-b",
  machineId: "machine-b",
  volumeId: "volume-b",
  resourceGeneration: 3,
} as const;

const identity = {
  reservationId: "reservation-a",
  tenantId: "tenant-a",
  resource: oldResource,
  workerFence: 7,
} as const;

const resultIdentity = {
  replacementId: "replacement-a",
  candidateOperationId: "candidate-operation-a",
  oldResource,
} as const;

const candidate = {
  resource: newResource,
  workerOrigin: "https://worker.example.test",
  wssPath: "/ingest",
  credentialDigest: "a".repeat(64),
  creationReceiptId: "creation-a",
} as const;

const operation = {
  replacementId: "replacement-a",
  old: identity,
  lifecycleAuthorityId: "authority-a",
  candidateOperationId: "candidate-operation-a",
  nextResourceGeneration: 3,
} as const;

test("lifecycle identity schemas enforce exact bounded tuples and nested identities", () => {
  expect(
    IngestResourceTuple.allows([
      "slot-a",
      "worker-a",
      "machine-a",
      "volume-a",
      2,
    ]),
  ).toBe(true);
  expect(
    IngestResourceTuple.allows(["slot-a", "worker-a", "machine-a", "volume-a"]),
  ).toBe(false);
  expect(
    IngestResourceTuple.allows([
      "slot-a",
      "worker-a",
      "machine-a",
      "volume-a",
      2,
      "extra",
    ]),
  ).toBe(false);
  expect(
    IngestResourceTuple.allows([
      "slot-a",
      "worker-a",
      "machine-a",
      "volume-a",
      0,
    ]),
  ).toBe(false);
  expect(
    IngestResourceTuple.allows([
      "slot-a",
      "worker-a",
      "machine-a",
      "volume-a",
      Number.MAX_SAFE_INTEGER + 1,
    ]),
  ).toBe(false);
  expect(
    IngestResourceTuple.allows([
      "x".repeat(257),
      "worker-a",
      "machine-a",
      "volume-a",
      2,
    ]),
  ).toBe(false);

  expect(IngestReservationIdentity.allows(identity)).toBe(true);
  expect(
    IngestReservationIdentity.allows({ ...identity, workerFence: null }),
  ).toBe(true);
  expect(
    IngestReservationIdentity.allows({
      ...identity,
      reservationId: "x".repeat(257),
    }),
  ).toBe(false);
  expect(
    IngestReservationIdentity.allows({
      reservationId: "reservation-a",
      tenantId: "tenant-a",
      resource: oldResource,
    }),
  ).toBe(false);
  expect(IngestReservationIdentity.allows({ ...identity, extra: true })).toBe(
    false,
  );
  expect(
    IngestReservationIdentity.allows({ ...identity, workerFence: 0 }),
  ).toBe(false);
  expect(
    IngestReservationIdentity.allows({
      ...identity,
      workerFence: Number.MAX_SAFE_INTEGER + 1,
    }),
  ).toBe(false);
  expect(
    IngestReservationIdentity.allows({
      ...identity,
      resource: { ...oldResource, resourceGeneration: -1 },
    }),
  ).toBe(false);

  expect(IngestLifecycleOperation.allows(operation)).toBe(true);
  expect(
    IngestLifecycleOperation.allows({
      ...operation,
      nextResourceGeneration: Number.MAX_SAFE_INTEGER + 1,
    }),
  ).toBe(false);
  expect(
    IngestLifecycleOperation.allows({
      ...operation,
      nextResourceGeneration: 0,
    }),
  ).toBe(false);
  expect(
    IngestLifecycleOperation.allows({ ...operation, unexpected: "field" }),
  ).toBe(false);
  expect(
    IngestLifecycleOperation.allows({
      ...operation,
      old: { ...identity, tenantId: "" },
    }),
  ).toBe(false);
});

test("replacement candidates and terminal reasons are strict and bounded", () => {
  expect(IngestReplacementCandidate.allows(candidate)).toBe(true);
  expect(
    IngestReplacementCandidate.allows({
      ...candidate,
      workerOrigin: "http://worker.example.test",
    }),
  ).toBe(false);
  expect(
    IngestReplacementCandidate.allows({
      ...candidate,
      workerOrigin: "https://" + "x".repeat(510),
    }),
  ).toBe(false);
  expect(
    IngestReplacementCandidate.allows({ ...candidate, wssPath: "ingest" }),
  ).toBe(false);
  expect(
    IngestReplacementCandidate.allows({
      ...candidate,
      wssPath: "/" + "x".repeat(256),
    }),
  ).toBe(false);
  expect(
    IngestReplacementCandidate.allows({
      ...candidate,
      credentialDigest: "A".repeat(64),
    }),
  ).toBe(false);
  expect(
    IngestReplacementCandidate.allows({
      ...candidate,
      credentialDigest: "a".repeat(63),
    }),
  ).toBe(false);
  expect(
    IngestReplacementCandidate.allows({
      ...candidate,
      creationReceiptId: "x".repeat(257),
    }),
  ).toBe(false);
  expect(
    IngestReplacementCandidate.allows({ ...candidate, extra: "receipt" }),
  ).toBe(false);

  for (const reason of ["completed", "fatal", "expired", "crashed", "startup"])
    expect(IngestTerminalReason.allows(reason)).toBe(true);
  expect(IngestTerminalReason.allows("recovered")).toBe(false);
});

test("old resource inspection and destruction variants carry proof only when successful", () => {
  for (const kind of ["present", "unknown"] as const)
    expect(OldResourceInspection.allows({ ...resultIdentity, kind })).toBe(
      true,
    );
  expect(
    OldResourceInspection.allows({
      ...resultIdentity,
      kind: "absent",
      destructionReceiptId: "destroyed-a",
      verificationDigest: "b".repeat(64),
      verifiedAt: "2026-10-03T01:23:45.123Z",
    }),
  ).toBe(true);
  expect(
    OldResourceInspection.allows({ ...resultIdentity, kind: "absent" }),
  ).toBe(false);
  expect(
    OldResourceInspection.allows({
      ...resultIdentity,
      kind: "unknown",
      destructionReceiptId: "fake-destruction-proof",
    }),
  ).toBe(false);
  expect(
    OldResourceInspection.allows({
      ...resultIdentity,
      kind: "absent",
      destructionReceiptId: "destroyed-a",
      verificationDigest: "b".repeat(64),
      verifiedAt: "2026-10-03T01:23:45Z",
    }),
  ).toBe(false);

  expect(
    OldResourceDestruction.allows({ ...resultIdentity, kind: "acknowledged" }),
  ).toBe(true);
  expect(
    OldResourceDestruction.allows({ ...resultIdentity, kind: "unknown" }),
  ).toBe(true);
  expect(
    OldResourceDestruction.allows({
      ...resultIdentity,
      kind: "unknown",
      destructionReceiptId: "fake-receipt",
    }),
  ).toBe(false);
});

test("candidate inspection, creation, and verification keep unknown outcomes evidence-free", () => {
  for (const kind of ["not_dispatched", "in_progress", "unknown"] as const)
    expect(CandidateInspection.allows({ ...resultIdentity, kind })).toBe(true);
  expect(
    CandidateInspection.allows({
      ...resultIdentity,
      kind: "candidate",
      candidate,
    }),
  ).toBe(true);
  expect(
    CandidateInspection.allows({
      ...resultIdentity,
      kind: "unknown",
      candidate,
    }),
  ).toBe(false);
  expect(
    CandidateInspection.allows({
      ...resultIdentity,
      kind: "not_dispatched",
      creationReceiptId: "fake",
    }),
  ).toBe(false);

  expect(CandidateCreation.allows({ ...resultIdentity, kind: "unknown" })).toBe(
    true,
  );
  expect(
    CandidateCreation.allows({
      ...resultIdentity,
      kind: "candidate",
      candidate,
    }),
  ).toBe(true);
  expect(
    CandidateCreation.allows({ ...resultIdentity, kind: "unknown", candidate }),
  ).toBe(false);

  expect(
    CandidateVerification.allows({ ...resultIdentity, kind: "invalid" }),
  ).toBe(true);
  expect(
    CandidateVerification.allows({ ...resultIdentity, kind: "unknown" }),
  ).toBe(true);
  expect(
    CandidateVerification.allows({
      ...resultIdentity,
      kind: "verified",
      candidate,
      cleanReceiptId: "clean-a",
      verificationDigest: "c".repeat(64),
      verifiedAt: "2026-10-03T01:23:45.123Z",
    }),
  ).toBe(true);
  expect(
    CandidateVerification.allows({
      ...resultIdentity,
      kind: "verified",
      candidate,
    }),
  ).toBe(false);
  expect(
    CandidateVerification.allows({
      ...resultIdentity,
      kind: "unknown",
      cleanReceiptId: "fake-clean",
    }),
  ).toBe(false);
  expect(
    CandidateVerification.allows({
      ...resultIdentity,
      kind: "verified",
      candidate,
      cleanReceiptId: "clean-a",
      verificationDigest: "c".repeat(64),
      verifiedAt: "2026-02-30T01:23:45.123Z",
    }),
  ).toBe(false);
});

test("replacement result variants reject extra properties and enforce page bounds", () => {
  expect(
    ReplacementRequestResult.allows({
      kind: "requested",
      replacementId: "replacement-a",
    }),
  ).toBe(true);
  expect(ReplacementRequestResult.allows({ kind: "unavailable" })).toBe(true);
  expect(ReplacementRequestResult.allows({ kind: "identity_mismatch" })).toBe(
    true,
  );
  expect(
    ReplacementRequestResult.allows({
      kind: "requested",
      replacementId: "replacement-a",
      evidence: "invented",
    }),
  ).toBe(false);
  expect(ReplacementFenceResult.allows({ kind: "fenced" })).toBe(true);
  expect(
    ReplacementFenceResult.allows({
      kind: "identity_mismatch",
      receiptId: "unapproved",
    }),
  ).toBe(false);
  for (const kind of [
    "complete",
    "unavailable",
    "stale_claim",
    "unknown",
    "invalid_evidence",
  ])
    expect(ReplacementRunResult.allows({ kind })).toBe(true);
  expect(
    ReplacementRunResult.allows({ kind: "complete", receiptId: "unapproved" }),
  ).toBe(false);
  expect(
    ReplacementPageResult.allows({
      kind: "page",
      afterId: "cursor",
      count: 64,
    }),
  ).toBe(true);
  expect(
    ReplacementPageResult.allows({ kind: "page", afterId: "", count: 0 }),
  ).toBe(true);
  expect(
    ReplacementPageResult.allows({
      kind: "page",
      afterId: "x".repeat(257),
      count: 1,
    }),
  ).toBe(false);
  expect(
    ReplacementPageResult.allows({
      kind: "page",
      afterId: "cursor",
      count: 65,
    }),
  ).toBe(false);
  expect(
    ReplacementPageResult.allows({
      kind: "page",
      afterId: "cursor",
      count: -1,
    }),
  ).toBe(false);
  expect(
    ReplacementPageResult.allows({
      kind: "page",
      afterId: "cursor",
      count: 1,
      extra: true,
    }),
  ).toBe(false);
});
