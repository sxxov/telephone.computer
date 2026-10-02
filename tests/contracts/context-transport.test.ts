import { expect, test } from "bun:test";

import {
  assertLocalContextResult,
  AuthorizeContextCall,
  CloseContext,
  ContextCallAuthorization,
  ContextCallIdentity,
  ContextCallSettlement,
  ContextClientFrame,
  ContextClosed,
  ContextServerFrame,
  ContextSocketAuthority,
  ContextSocketGrant,
  ContextSocketIdentity,
  ContextSocketSelection,
  CONTEXT_CALL_RESERVED_BYTES,
  LocalOwnerContextQuery,
  LocalOwnerContextResult,
  MAX_CONTEXT_CALL_BYTES,
  MAX_CONTEXT_CALLS,
  MAX_CONTEXT_CALL_MS,
  MAX_CONTEXT_RESULT_BYTES,
  MAX_LOCAL_CONTEXT_ITEMS,
  MAX_LOCAL_CONTEXT_REQUEST_BYTES,
  MAX_LOCAL_CONTEXT_RESULT_BYTES,
  type ContextSocketGrant as ContextSocketGrantValue,
  type LocalContextSource as LocalContextSourceValue,
  type LocalOwnerContextQuery as LocalOwnerContextQueryValue,
  type LocalOwnerContextResult as LocalOwnerContextResultValue,
} from "../../packages/contracts/src/context.js";
import {
  IssueContextTicket,
  IssueContextTicketResult,
} from "../../packages/contracts/src/control.js";
import {
  IngestClientFrame,
  IngestServerFrame,
} from "../../packages/contracts/src/ingest.js";

const chat = {
  network: "whatsapp",
  accountId: "account-1",
  conversationId: "conversation-1",
} as const;
const source: LocalContextSourceValue = {
  chat,
  messageId: "message-1",
  partId: "part-1",
};
const scope = {
  actorId: "actor-1",
  sessionId: "session-1",
  registrationId: "registration-1",
  sourceLinkId: "source-link-1",
  ownerConnectionId: "owner-connection-1",
  connectionId: "0123456789abcdef0123456789abcdef0123456789abcdef",
  connectionGeneration: "abcdef0123456789abcdef0123456789abcdef0123456789",
  linkEpoch: "fedcba9876543210fedcba9876543210fedcba9876543210",
  groupId: "group-1",
  chat: {
    network: "whatsapp",
    accountId: "account-1",
    conversationId: "conversation-1",
  },
  accessRevision: 1,
  ruleRevision: 2,
  assignmentId: "assignment-1",
  assignmentEpoch: 3,
} as const;
const resource = {
  slotId: "slot-1",
  workerId: "worker-1",
  machineId: "machine-1",
  volumeId: "volume-1",
  resourceGeneration: 4,
} as const;
const grant: ContextSocketGrantValue = {
  scope,
  resource,
  reservationId: "reservation-1",
  reservationUntil: "2026-10-03T10:00:00.000Z",
  workerFence: 5,
  grantId: "grant-1",
  socketId: "socket-1",
  socketUntil: "2026-10-03T09:59:30.000Z",
  purpose: "context_read",
};
const call = {
  grantId: grant.grantId,
  socketId: grant.socketId,
  callId: "call-1",
  ordinal: 1,
};
const requestDigest = "a".repeat(64);
const deadlineToken = "deadline-1";
const query: LocalOwnerContextQueryValue = {
  version: 1,
  connectionId: scope.connectionId,
  generation: scope.connectionGeneration,
  accountId: scope.chat.accountId,
  chat: scope.chat,
  throughSequence: null,
  kind: "ids",
  sources: [source],
};
const localResult: LocalOwnerContextResultValue = {
  version: 1,
  connectionId: scope.connectionId,
  generation: scope.connectionGeneration,
  accountId: scope.chat.accountId,
  chat: scope.chat,
  requestedThroughSequence: null,
  kind: "ids",
  status: "ok",
  throughSequence: "1",
  coverage: "local_partial",
  items: [{ requested: source, status: "missing" }],
};

test("context client and server frames are strict, disjoint envelopes", () => {
  const clientReady = {
    version: 1,
    kind: "context_ready",
    grantId: grant.grantId,
    socketId: grant.socketId,
  };
  const clientResult = {
    version: 1,
    kind: "context_result",
    ...call,
    requestDigest,
    deadlineToken,
    result: localResult,
  };
  const serverConnected = {
    version: 1,
    kind: "context_connected",
    authority: { kind: "context_authorized", grant, remainingMs: 30_000 },
  };
  const serverCall = {
    version: 1,
    kind: "context_call",
    ...call,
    requestDigest,
    deadlineToken,
    remainingMs: MAX_CONTEXT_CALL_MS,
    query,
  };

  expect(ContextClientFrame.allows(clientReady)).toBe(true);
  expect(ContextClientFrame.allows(clientResult)).toBe(true);
  expect(ContextServerFrame.allows(serverConnected)).toBe(true);
  expect(ContextServerFrame.allows(serverCall)).toBe(true);

  for (const invalid of [
    { ...clientReady, kind: "context_call" },
    { ...clientResult, serverOnly: true },
    { ...clientResult, result: null },
    { ...clientResult, query },
  ]) {
    expect(ContextClientFrame.allows(invalid)).toBe(false);
  }
  for (const invalid of [
    { ...serverConnected, grant },
    { ...serverCall, result: localResult },
    { ...serverCall, deadlineToken: null },
    { ...serverCall, version: 2 },
    { ...serverCall, remainingMs: MAX_CONTEXT_CALL_MS + 1 },
    { ...serverCall, requestDigest: "A".repeat(64) },
    { ...serverCall, query: { ...query, groupId: "group-override" } },
  ]) {
    expect(ContextServerFrame.allows(invalid)).toBe(false);
  }
  expect(ContextClientFrame.allows(serverConnected)).toBe(false);
  expect(ContextClientFrame.allows(serverCall)).toBe(false);
  expect(ContextServerFrame.allows(clientReady)).toBe(false);
  expect(ContextServerFrame.allows(clientResult)).toBe(false);
});

test("context transport purpose cannot be confused with upload frames", () => {
  expect(ContextSocketGrant.allows(grant)).toBe(true);
  expect(ContextSocketGrant.allows({ ...grant, purpose: "upload" })).toBe(
    false,
  );
  expect(ContextSocketGrant.allows({ ...grant, unexpected: "field" })).toBe(
    false,
  );
  expect(
    ContextServerFrame.allows({ version: 1, kind: "connected", grant }),
  ).toBe(false);
  expect(
    ContextClientFrame.allows({ kind: "lease", operationId: "operation-1" }),
  ).toBe(false);

  const uploadLease = { kind: "lease", operationId: "operation-1" };
  const uploadRelease = {
    kind: "release",
    leaseId: "lease-1",
    leaseGeneration: 1,
  };
  expect(IngestClientFrame.allows(uploadLease)).toBe(true);
  expect(IngestClientFrame.allows(uploadRelease)).toBe(true);
  expect(IngestClientFrame.allows({ ...uploadLease, grantId: "grant-1" })).toBe(
    false,
  );
  expect(
    IngestServerFrame.allows({
      kind: "connected",
      grant: { ...grant, purpose: undefined },
    }),
  ).toBe(false);
});

test("socket, call, ticket, and settlement contracts enforce their exact bounds", () => {
  expect(
    ContextSocketIdentity.allows({ grantId: "grant-1", socketId: "socket-1" }),
  ).toBe(true);
  expect(ContextSocketSelection.allows({ ...call, scope })).toBe(false);
  expect(
    ContextSocketSelection.allows({
      grantId: "grant-1",
      socketId: "socket-1",
      scope,
    }),
  ).toBe(true);
  expect(
    ContextSocketAuthority.allows({
      kind: "context_authorized",
      grant,
      remainingMs: 30_000,
    }),
  ).toBe(true);
  expect(
    ContextSocketAuthority.allows({
      kind: "context_authorized",
      grant,
      remainingMs: 30_001,
    }),
  ).toBe(false);

  expect(ContextCallIdentity.allows(call)).toBe(true);
  for (const ordinal of [
    0,
    1.5,
    MAX_CONTEXT_CALLS + 1,
    Number.MAX_SAFE_INTEGER,
    "1",
  ]) {
    expect(ContextCallIdentity.allows({ ...call, ordinal })).toBe(false);
  }
  for (const invalid of [
    { ...call, callId: null },
    { ...call, grantId: "" },
    { ...call, ordinal: null },
  ]) {
    expect(ContextCallIdentity.allows(invalid)).toBe(false);
  }
  expect(
    AuthorizeContextCall.allows({
      grantId: call.grantId,
      socketId: call.socketId,
      callId: call.callId,
      requestEnvelopeBytes: MAX_CONTEXT_CALL_BYTES,
    }),
  ).toBe(true);
  for (const requestEnvelopeBytes of [0, 1.5, MAX_CONTEXT_CALL_BYTES + 1]) {
    expect(
      AuthorizeContextCall.allows({
        grantId: call.grantId,
        socketId: call.socketId,
        callId: call.callId,
        requestEnvelopeBytes,
      }),
    ).toBe(false);
  }

  const authorization = {
    kind: "context_call_authorized",
    ...call,
    grant,
    authorizedAt: "2026-10-03T09:59:00.000Z",
    expiresAt: "2026-10-03T09:59:05.000Z",
    remainingMs: MAX_CONTEXT_CALL_MS,
  };
  const settlement = {
    kind: "context_settled",
    ...call,
    grant,
    remainingMs: 1,
  };
  expect(ContextCallAuthorization.allows(authorization)).toBe(true);
  expect(ContextCallSettlement.allows(settlement)).toBe(true);
  expect(
    ContextCallAuthorization.allows({ ...authorization, remainingMs: 5001 }),
  ).toBe(false);
  expect(ContextCallSettlement.allows({ ...settlement, extra: null })).toBe(
    false,
  );
  expect(
    CloseContext.allows({
      kind: "close_socket",
      grantId: call.grantId,
      socketId: call.socketId,
    }),
  ).toBe(true);
  expect(CloseContext.allows({ kind: "cancel_call", ...call })).toBe(true);
  expect(
    ContextClosed.allows({
      kind: "context_closed",
      grantId: call.grantId,
      socketId: call.socketId,
    }),
  ).toBe(true);
  expect(
    ContextClosed.allows({ kind: "context_call_cancelled", ...call }),
  ).toBe(true);

  const ticketInput = {
    operationId: "operation-1",
    registrationId: scope.registrationId,
    sourceLinkId: scope.sourceLinkId,
    groupId: scope.groupId,
    chat: scope.chat,
    connectionGeneration: scope.connectionGeneration,
    expectedAccessRevision: 1,
    expectedRuleRevision: 2,
    assignmentId: scope.assignmentId,
    assignmentEpoch: scope.assignmentEpoch,
    reservationId: grant.reservationId,
    purpose: "context_read",
  };
  expect(IssueContextTicket.allows(ticketInput)).toBe(true);
  expect(IssueContextTicket.allows({ ...ticketInput, purpose: "upload" })).toBe(
    false,
  );
  const ticketResult = {
    kind: "ticket",
    purpose: "context_read",
    scope,
    resource,
    reservationId: grant.reservationId,
    reservationUntil: grant.reservationUntil,
    workerFence: grant.workerFence,
    workerURL: "https://ingest.example.test",
    grantId: grant.grantId,
    ticket: "b".repeat(64),
    ticketUntil: grant.socketUntil,
    remainingMs: 30_000,
  };
  expect(IssueContextTicketResult.allows(ticketResult)).toBe(true);
  expect(
    IssueContextTicketResult.allows({ ...ticketResult, remainingMs: null }),
  ).toBe(false);
});

test("wire envelope caps stay distinct from the unchanged local query and result caps", () => {
  expect(MAX_CONTEXT_CALL_BYTES).toBe(16 * 1024);
  expect(MAX_CONTEXT_RESULT_BYTES).toBe(80 * 1024);
  expect(CONTEXT_CALL_RESERVED_BYTES).toBe(
    MAX_CONTEXT_CALL_BYTES + MAX_CONTEXT_RESULT_BYTES,
  );
  expect(MAX_CONTEXT_CALLS).toBe(8);
  expect(MAX_CONTEXT_CALL_MS).toBe(5000);
  expect(MAX_LOCAL_CONTEXT_ITEMS).toBe(16);
  expect(MAX_LOCAL_CONTEXT_REQUEST_BYTES).toBe(8 * 1024);
  expect(MAX_LOCAL_CONTEXT_RESULT_BYTES).toBe(64 * 1024);
  expect(MAX_CONTEXT_CALL_BYTES).toBeGreaterThan(
    MAX_LOCAL_CONTEXT_REQUEST_BYTES,
  );
  expect(MAX_CONTEXT_RESULT_BYTES).toBeGreaterThan(
    MAX_LOCAL_CONTEXT_RESULT_BYTES,
  );
});

test("shared causal assertion retains ordered ID and neighbor cursor checks", () => {
  const repeatedSource = { ...source, messageId: "repeat" };
  const repeatedQuery: LocalOwnerContextQueryValue = {
    ...query,
    sources: [repeatedSource, source, repeatedSource],
  };
  const orderedResult: LocalOwnerContextResultValue = {
    ...localResult,
    items: [
      { requested: repeatedSource, status: "missing" },
      { requested: source, status: "unavailable" },
      { requested: repeatedSource, status: "ambiguous" },
    ],
  };
  expect(
    assertLocalContextResult("whatsapp", repeatedQuery, orderedResult),
  ).toBe(orderedResult);
  expect(
    LocalOwnerContextResult.allows({ ...orderedResult, coverage: "complete" }),
  ).toBe(false);
  expect(() =>
    assertLocalContextResult("whatsapp", repeatedQuery, {
      ...orderedResult,
      items: [
        orderedResult.items[1]!,
        orderedResult.items[0]!,
        orderedResult.items[2]!,
      ],
    }),
  ).toThrow("Native local context ID mismatch");

  const neighborQuery: LocalOwnerContextQueryValue = {
    ...query,
    kind: "local_neighbors",
    anchor: source,
    direction: "before",
    limit: 2,
    cursorSequence: "10",
    throughSequence: "10",
  };
  const neighborResult: LocalOwnerContextResultValue = {
    version: 1,
    connectionId: scope.connectionId,
    generation: scope.connectionGeneration,
    accountId: scope.chat.accountId,
    chat: scope.chat,
    requestedThroughSequence: "10",
    kind: "local_neighbors",
    status: "ok",
    throughSequence: "10",
    coverage: "local_partial",
    anchor: source,
    direction: "before",
    rows: [],
    nextCursorSequence: null,
  };
  expect(
    assertLocalContextResult("whatsapp", neighborQuery, neighborResult),
  ).toBe(neighborResult);
  expect(() =>
    assertLocalContextResult("whatsapp", neighborQuery, {
      ...neighborResult,
      direction: "after",
    }),
  ).toThrow("Native local context echo mismatch");
  expect(() =>
    assertLocalContextResult("whatsapp", neighborQuery, {
      ...neighborResult,
      nextCursorSequence: "9",
    }),
  ).toThrow("Native local context cursor mismatch");
});
