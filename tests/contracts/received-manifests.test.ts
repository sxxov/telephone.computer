import { expect, test } from "bun:test";
import { createHash } from "node:crypto";

import {
  CanonicalReceivedGrant,
  MAX_RECEIVED_METADATA_BYTES,
  MAX_UPLOAD_BATCH_BYTES,
  RecordReceivedManifest,
  RecordedReceivedManifest,
  ReceivedMember,
  StageDeclaration,
  UploadObservationBody,
  type ReceivedMember as ReceivedMemberValue,
  type IngestSocketGrant,
  type StageDeclaration as StageDeclarationValue,
  type UploadObservationBody as UploadObservationBodyValue,
} from "../../packages/contracts/src/ingest";
import { MAX_LOCAL_TEXT_LENGTH } from "../../packages/contracts/src/connector";

const chat = {
  network: "whatsapp",
  accountId: "account-1",
  conversationId: "chat-1",
} as const;

const scope: IngestSocketGrant["scope"] = {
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

const grant: IngestSocketGrant = {
  scope,
  resource: {
    slotId: "slot-1",
    workerId: "worker-1",
    machineId: "machine-1",
    volumeId: "volume-1",
    resourceGeneration: 6,
  },
  reservationId: "reservation-1",
  reservationUntil: "2026-10-02T01:00:00.000Z",
  workerFence: 7,
  grantId: "grant-1",
  socketId: "socket-1",
  socketUntil: "2026-10-02T00:30:00.000Z",
};

function declaration(
  overrides: r<Partial<StageDeclarationValue>> = {},
): StageDeclarationValue {
  return {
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
    bodyBytes: 4096,
    observationCount: 4,
    ...overrides,
  };
}

function receivedManifest(
  members: r<readonly unknown[]>,
  proposedGrant: r<IngestSocketGrant> = grant,
  proposedDeclaration: r<StageDeclarationValue> = declaration({
    observationCount: members.length,
  }),
  claimId = "claim-1",
): Record<string, unknown> {
  return {
    claimId,
    grant: proposedGrant,
    declaration: proposedDeclaration,
    members,
  };
}

test("received manifest preserves the identity-only projection for every v2 variant", () => {
  const timestamp = "2026-10-02T01:02:03.123456789Z";
  const body: UploadObservationBodyValue = {
    version: 2,
    connectionId: "connection-1",
    connectionGeneration: "generation-1",
    chat,
    after: "0",
    through: "4",
    observations: [
      {
        kind: "message",
        sequence: "1",
        eventId: "event-message",
        observedAt: timestamp,
        source: { chat, messageId: "message-1", partId: "attachment-1" },
        senderId: "sender-private",
        sourceTimestamp: timestamp,
        originalMessageAt: timestamp,
        text: "private message text",
        mediaHandle: "private-media-handle",
        replyTo: { chat, messageId: "reply-target" },
      },
      {
        kind: "edit",
        sequence: "2",
        eventId: "event-edit",
        observedAt: timestamp,
        source: { chat, messageId: "message-1", revisionId: "revision-1" },
        text: "private edited text",
      },
      {
        kind: "delete_part",
        sequence: "3",
        eventId: "event-delete-part",
        observedAt: timestamp,
        source: { chat, messageId: "message-1", partId: "" },
      },
      {
        kind: "delete_message",
        sequence: "4",
        eventId: "event-delete-message",
        observedAt: timestamp,
        source: { chat, messageId: "message-2" },
      },
    ],
  };

  expect(UploadObservationBody.allows(body)).toBe(true);
  const parsedBody = UploadObservationBody.assert(body);
  const members: ReceivedMemberValue[] = [
    {
      kind: "message",
      sequence: "1",
      eventId: "event-message",
      observedAt: timestamp,
      source: { chat, messageId: "message-1", partId: "attachment-1" },
      sourceTimestamp: timestamp,
      originalMessageAt: timestamp,
    },
    {
      kind: "edit",
      sequence: "2",
      eventId: "event-edit",
      observedAt: timestamp,
      source: { chat, messageId: "message-1", revisionId: "revision-1" },
    },
    {
      kind: "delete_part",
      sequence: "3",
      eventId: "event-delete-part",
      observedAt: timestamp,
      source: { chat, messageId: "message-1", partId: "" },
    },
    {
      kind: "delete_message",
      sequence: "4",
      eventId: "event-delete-message",
      observedAt: timestamp,
      source: { chat, messageId: "message-2" },
    },
  ];
  expect(parsedBody.observations).toHaveLength(members.length);
  expect(
    RecordReceivedManifest.assert(receivedManifest(members)).members,
  ).toEqual(members);
  expect(
    ReceivedMember.allows({
      ...members[0],
      senderId: "must-not-be-retained",
    }),
  ).toBe(false);
  expect(
    ReceivedMember.allows({
      ...members[0],
      text: "must-not-be-retained",
    }),
  ).toBe(false);
  expect(
    ReceivedMember.allows({
      ...members[0],
      mediaHandle: "must-not-be-retained",
    }),
  ).toBe(false);
  expect(
    ReceivedMember.allows({
      ...members[0],
      replyTo: { chat, messageId: "reply-target" },
    }),
  ).toBe(false);
  expect(members[2]).toHaveProperty("source.partId", "");
  expect(members[3]).not.toHaveProperty("source.partId");
  expect(members[1]).toHaveProperty("source.revisionId", "revision-1");
  expect(members[0]).not.toHaveProperty("source.revisionId");
  expect(members[0]).toHaveProperty("observedAt", timestamp);
  expect(members[0]).toHaveProperty("sourceTimestamp", timestamp);
});

test("received request and acknowledgment schemas reject extra or noncanonical values", () => {
  const member = {
    kind: "delete_part",
    sequence: "3",
    eventId: "event-3",
    observedAt: null,
    source: { chat, messageId: "message-1", partId: "" },
  };
  const input = receivedManifest([member]);
  expect(RecordReceivedManifest.allows(input)).toBe(true);
  expect(RecordReceivedManifest.allows({ ...input, ownerId: "forged" })).toBe(
    false,
  );
  expect(
    RecordReceivedManifest.allows(
      receivedManifest([{ ...member, transcript: "must not be persisted" }]),
    ),
  ).toBe(false);
  expect(
    RecordReceivedManifest.allows(
      receivedManifest([
        {
          kind: "message",
          sequence: "1",
          eventId: "event-1",
          observedAt: null,
          source: { chat, messageId: "message-1" },
          sourceTimestamp: "2026-10-02T01:02:03.123456789Z",
          originalMessageAt: "2026-10-02T01:02:03.123456788Z",
        },
      ]),
    ),
  ).toBe(false);
  expect(
    CanonicalReceivedGrant.allows({
      ...grant,
      socketUntil: "2026-10-02T00:30:00Z",
    }),
  ).toBe(false);
  expect(
    RecordReceivedManifest.allows(
      receivedManifest([member], {
        ...grant,
        reservationUntil: "2026-10-02T01:00:00.0Z",
      }),
    ),
  ).toBe(false);
  expect(StageDeclaration.allows(declaration())).toBe(true);

  const acknowledgment = {
    kind: "recorded",
    batchId: "batch-1",
    claimId: "claim-1",
    bodySha256: "b".repeat(64),
    workerFence: 7,
  };
  expect(RecordedReceivedManifest.allows(acknowledgment)).toBe(true);
  expect(
    RecordedReceivedManifest.allows({
      ...acknowledgment,
      kind: "duplicate",
    }),
  ).toBe(true);
  expect(
    RecordedReceivedManifest.allows({
      ...acknowledgment,
      scope: grant.scope,
    }),
  ).toBe(false);
  expect(
    RecordedReceivedManifest.allows({
      ...acknowledgment,
      bodySha256: "B".repeat(64),
    }),
  ).toBe(false);
  expect(
    RecordedReceivedManifest.allows({
      ...acknowledgment,
      workerFence: 0,
    }),
  ).toBe(false);
});

function maximalOpaqueId(index: number): string {
  return `${"\u0001".repeat(250)}${String(index).padStart(6, "0")}`;
}

function projectReceivedMember(
  event: r<UploadObservationBodyValue["observations"][number]>,
): ReceivedMemberValue {
  const identity = {
    sequence: event.sequence,
    eventId: event.eventId,
    observedAt: event.observedAt,
  };
  switch (event.kind) {
    case "message":
      return {
        ...identity,
        kind: "message",
        source: event.source,
        sourceTimestamp: event.sourceTimestamp,
        originalMessageAt: event.originalMessageAt,
      };
    case "edit":
      return { ...identity, kind: "edit", source: event.source };
    case "delete_part":
      return { ...identity, kind: "delete_part", source: event.source };
    case "delete_message":
      return { ...identity, kind: "delete_message", source: event.source };
  }
}

function maximalBody(
  textLength: number,
  firstMessageExtra = 0,
): UploadObservationBodyValue {
  const wideChat = {
    network: "whatsapp",
    accountId: maximalOpaqueId(900),
    realmId: "💬".repeat(128),
    conversationId: maximalOpaqueId(901),
  } as const;
  return {
    version: 2,
    connectionId: maximalOpaqueId(902),
    connectionGeneration: maximalOpaqueId(903),
    chat: wideChat,
    after: "0",
    through: "100",
    observations: Array.from({ length: 100 }, (_unused, index) => ({
      kind: "message" as const,
      sequence: String(index + 1),
      eventId: maximalOpaqueId(index),
      observedAt: "2026-10-02T01:02:03.123456789Z",
      source: {
        chat: wideChat,
        messageId: maximalOpaqueId(index + 1000),
        partId: maximalOpaqueId(index + 2000),
      },
      senderId: "💬".repeat(128),
      sourceTimestamp: "2026-10-02T01:02:03.123456789Z",
      originalMessageAt: "2026-10-02T01:02:03.123456789Z",
      text: "x".repeat(textLength + (index === 0 ? firstMessageExtra : 0)),
    })),
  };
}

function bodyBytes(body: r<UploadObservationBodyValue>): number {
  return new TextEncoder().encode(JSON.stringify(body)).byteLength;
}

test("maximal accepted v2 body fits the exact received-manifest request cap", () => {
  expect(MAX_RECEIVED_METADATA_BYTES).toBe(1_310_720);
  expect(MAX_RECEIVED_METADATA_BYTES).toBe(MAX_UPLOAD_BATCH_BYTES + 262_144);
  expect("💬".repeat(128).length).toBe(256);
  expect(maximalOpaqueId(0).length).toBe(256);

  let low = 0;
  let high = MAX_LOCAL_TEXT_LENGTH;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (bodyBytes(maximalBody(middle)) <= MAX_UPLOAD_BATCH_BYTES) low = middle;
    else high = middle - 1;
  }
  let body = maximalBody(low);
  const spareBytes = MAX_UPLOAD_BATCH_BYTES - bodyBytes(body);
  body = maximalBody(low, spareBytes);
  expect(UploadObservationBody.allows(body)).toBe(true);
  expect(bodyBytes(body)).toBe(MAX_UPLOAD_BATCH_BYTES);

  const members = body.observations.map(projectReceivedMember);
  const maximalScope: IngestSocketGrant["scope"] = {
    actorId: maximalOpaqueId(3000),
    sessionId: maximalOpaqueId(3001),
    registrationId: maximalOpaqueId(3002),
    sourceLinkId: maximalOpaqueId(3003),
    ownerConnectionId: maximalOpaqueId(3004),
    connectionId: "1".repeat(48),
    connectionGeneration: "2".repeat(48),
    linkEpoch: "3".repeat(48),
    groupId: maximalOpaqueId(3005),
    chat: {
      network: "whatsapp",
      accountId: maximalOpaqueId(3006),
      realmId: maximalOpaqueId(3007),
      conversationId: maximalOpaqueId(3008),
    },
    accessRevision: Number.MAX_SAFE_INTEGER,
    ruleRevision: Number.MAX_SAFE_INTEGER,
    assignmentId: maximalOpaqueId(3009),
    assignmentEpoch: Number.MAX_SAFE_INTEGER,
  };
  const maximalGrant: IngestSocketGrant = {
    scope: maximalScope,
    resource: {
      slotId: maximalOpaqueId(3010),
      workerId: maximalOpaqueId(3011),
      machineId: maximalOpaqueId(3012),
      volumeId: maximalOpaqueId(3013),
      resourceGeneration: Number.MAX_SAFE_INTEGER,
    },
    reservationId: maximalOpaqueId(3014),
    reservationUntil: "2026-10-02T01:00:00.000Z",
    workerFence: Number.MAX_SAFE_INTEGER,
    grantId: maximalOpaqueId(3015),
    socketId: maximalOpaqueId(3016),
    socketUntil: "2026-10-02T00:30:00.000Z",
  };
  const maximalDeclaration = declaration({
    operationId: maximalOpaqueId(3017),
    batchId: maximalOpaqueId(3018),
    leaseId: maximalOpaqueId(3019),
    leaseGeneration: Number.MAX_SAFE_INTEGER,
    scopeId: "9223372036854775807",
    windowId: "9223372036854775807",
    windowAfter: "9223372036854775806",
    windowThrough: "9223372036854775807",
    subsetAfter: "9223372036854775806",
    subsetThrough: "9223372036854775807",
    bodySha256: createHash("sha256").update(JSON.stringify(body)).digest("hex"),
    bodyBytes: MAX_UPLOAD_BATCH_BYTES,
    observationCount: 100,
  });
  const request = RecordReceivedManifest.assert(
    receivedManifest(
      members,
      maximalGrant,
      maximalDeclaration,
      maximalOpaqueId(3020),
    ),
  );
  const encodedBytes = new TextEncoder().encode(
    JSON.stringify(request),
  ).byteLength;
  expect(request.members).toHaveLength(100);
  expect(encodedBytes).toBeLessThanOrEqual(MAX_RECEIVED_METADATA_BYTES);
});
