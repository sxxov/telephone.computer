import { expect, test } from "bun:test";

import {
  AdmitFirstOriginal,
  isOrdinaryOriginal,
  OriginalMemberResult,
  UploadObservationBody as StrictUploadBody,
  type UploadObservationBody,
} from "../../../packages/contracts/src/ingest.js";
import type { SourceMessageRef } from "../../../packages/contracts/src/source.js";
import {
  exactOriginalInstant,
  firstOriginalIdentity,
  firstOriginalSemanticDigest,
} from "../../packages/storage/src/source-original-identity.js";

const semanticDigest = "a".repeat(64);

test("strict upload selection and server digest share ordinary-original eligibility", () => {
  const ordinary = {
    kind: "message",
    sequence: "1",
    eventId: "event-empty-part",
    observedAt: "2026-09-30T08:00:02.000Z",
    source: {
      chat: {
        network: "whatsapp" as const,
        accountId: "account-a",
        conversationId: "chat-a",
      },
      messageId: "message-a",
    },
    senderId: "sender-a",
    sourceTimestamp: "2026-09-30T08:00:00.000Z",
    originalMessageAt: "2026-09-30T08:00:00.000Z",
    text: "original text",
  };
  const emptyPart = { ...ordinary, source: { ...ordinary.source, partId: "" } };
  const regularPart = {
    ...ordinary,
    eventId: "event-regular-part",
    source: { ...ordinary.source, partId: "part-a" },
  };
  const absentPart = { ...ordinary, eventId: "event-absent-part" };
  const instagram = {
    ...regularPart,
    eventId: "event-instagram",
    originalMessageAt: null,
    source: {
      ...regularPart.source,
      chat: { ...regularPart.source.chat, network: "instagram" as const },
    },
  };
  const realm = {
    ...regularPart,
    eventId: "event-realm",
    source: {
      ...regularPart.source,
      chat: { ...regularPart.source.chat, realmId: "realm-a" },
    },
  };
  const media = {
    ...regularPart,
    eventId: "event-media",
    mediaHandle: "media-a",
  };
  const unqualifiedDate = {
    ...regularPart,
    eventId: "event-unqualified-date",
    originalMessageAt: null,
  };
  const unobserved = {
    ...regularPart,
    eventId: "event-unobserved",
    observedAt: null,
  };
  const edit = {
    kind: "edit",
    sequence: "9",
    eventId: "event-edit",
    observedAt: "2026-09-30T08:00:02.000Z",
    source: { ...regularPart.source, revisionId: "revision-a" },
  };
  const observations = [
    absentPart,
    emptyPart,
    instagram,
    realm,
    media,
    unqualifiedDate,
    unobserved,
    edit,
    regularPart,
  ];
  const body = {
    version: 2,
    connectionId: "connection-a",
    connectionGeneration: "generation-a",
    chat: ordinary.source.chat,
    after: "0",
    through: "9",
    observations,
  };
  expect(StrictUploadBody.allows(body)).toBe(true);
  const validatedBody = StrictUploadBody.assert(body);
  const selected = validatedBody.observations.find(isOrdinaryOriginal);
  expect(selected?.eventId).toBe("event-empty-part");
  for (const member of validatedBody.observations) {
    const eligible = isOrdinaryOriginal(member);
    expect(firstOriginalSemanticDigest("owner-a", member) !== null).toBe(
      eligible,
    );
  }
  const regular = validatedBody.observations[8];
  if (selected === undefined || regular === undefined)
    throw new Error("Expected qualified source parts");
  expect(firstOriginalSemanticDigest("owner-a", selected)).not.toBe(
    firstOriginalSemanticDigest("owner-a", regular),
  );
  const absent = validatedBody.observations[0];
  const revisionedEdit = validatedBody.observations[7];
  if (absent === undefined || revisionedEdit === undefined)
    throw new Error("Expected ineligible source rows");
  expect(firstOriginalSemanticDigest("owner-a", absent)).toBeNull();
  expect(firstOriginalSemanticDigest("owner-a", revisionedEdit)).toBeNull();
});

test("malformed source revisions are rejected before ordinary-original selection", () => {
  const malformedMessage = {
    kind: "message",
    sequence: "1",
    eventId: "event-revision",
    observedAt: "2026-09-30T08:00:02.000Z",
    source: {
      chat: {
        network: "whatsapp",
        accountId: "account-a",
        conversationId: "chat-a",
      },
      messageId: "message-a",
      partId: "part-a",
      revisionId: "revision-a",
    },
    senderId: "sender-a",
    sourceTimestamp: "2026-09-30T08:00:00.000Z",
    originalMessageAt: "2026-09-30T08:00:00.000Z",
    text: "edited source must not be original admission",
  };
  const malformedEdit = {
    kind: "edit",
    sequence: "1",
    eventId: "event-revision-edit",
    observedAt: "2026-09-30T08:00:02.000Z",
    source: { ...malformedMessage.source, revisionId: "" },
  };
  const body = {
    version: 2,
    connectionId: "connection-a",
    connectionGeneration: "generation-a",
    chat: {
      network: "whatsapp",
      accountId: "account-a",
      conversationId: "chat-a",
    },
    after: "0",
    through: "1",
    observations: [malformedMessage],
  };
  expect(StrictUploadBody.allows(body)).toBe(false);
  expect(
    StrictUploadBody.allows({ ...body, observations: [malformedEdit] }),
  ).toBe(false);
  const validEdit = {
    kind: "edit",
    sequence: "1",
    eventId: "event-valid-edit",
    observedAt: "2026-09-30T08:00:02.000Z",
    source: { ...malformedMessage.source, revisionId: "revision-a" },
    text: "edited text",
  };
  const validBody = { ...body, observations: [validEdit] };
  expect(StrictUploadBody.allows(validBody)).toBe(true);
  const validatedBody = StrictUploadBody.assert(validBody);
  expect(validatedBody.observations.find(isOrdinaryOriginal)).toBeUndefined();
  const revisionedEdit = validatedBody.observations[0];
  if (revisionedEdit === undefined) throw new Error("Expected revisioned edit");
  expect(firstOriginalSemanticDigest("owner-a", revisionedEdit)).toBeNull();
});

test("first-original RPC contracts are strict across terminal outcomes", () => {
  const request = {
    reservationId: "reservation-a",
    grantId: "grant-a",
    socketId: "socket-a",
    claimId: "stage-claim-a",
    batchId: "batch-a",
    memberIndex: 0,
    digestVersion: 1,
    semanticDigest,
  };
  expect(AdmitFirstOriginal.allows(request)).toBe(true);
  expect(AdmitFirstOriginal.allows({ ...request, workerFence: 1 })).toBe(false);
  expect(AdmitFirstOriginal.allows({ ...request, memberIndex: 100 })).toBe(
    false,
  );
  expect(AdmitFirstOriginal.allows({ ...request, digestVersion: 2 })).toBe(
    false,
  );
  expect(AdmitFirstOriginal.allows({ ...request, semanticDigest: "bad" })).toBe(
    false,
  );

  const echo = {
    batchId: "batch-a",
    memberIndex: 0,
    stageClaimId: "stage-claim-a",
    operationId: "b".repeat(64),
    workerFence: 3,
    digestVersion: 1,
    semanticDigest,
  };
  expect(
    OriginalMemberResult.allows({
      ...echo,
      kind: "historical_admitted",
      sourceClaimId: "c".repeat(64),
      sourceRefId: "d".repeat(64),
      barrier: "settled",
    }),
  ).toBe(true);
  expect(
    OriginalMemberResult.allows({
      ...echo,
      kind: "historical_replay",
      sourceClaimId: "c".repeat(64),
      sourceRefId: "d".repeat(64),
      barrier: "settled",
    }),
  ).toBe(true);
  expect(
    OriginalMemberResult.allows({
      ...echo,
      kind: "source_rejected",
      reason: "semantic_conflict",
      barrier: "rejected",
    }),
  ).toBe(true);
  expect(
    OriginalMemberResult.allows({
      ...echo,
      kind: "source_rejected",
      reason: "final_source_cas",
      barrier: "rejected",
    }),
  ).toBe(true);
  expect(
    OriginalMemberResult.allows({
      ...echo,
      kind: "source_pending",
      barrier: "pending",
    }),
  ).toBe(true);
  expect(
    OriginalMemberResult.allows({
      ...echo,
      kind: "source_pending",
      barrier: "settled",
    }),
  ).toBe(false);
  expect(
    OriginalMemberResult.allows({
      ...echo,
      kind: "historical_replay",
      sourceClaimId: "c".repeat(64),
      sourceRefId: "d".repeat(64),
      barrier: "settled",
      reason: "semantic_conflict",
    }),
  ).toBe(false);
});

test("worst-case control-character escaping stays within RPC byte budgets", () => {
  const escapedId = "\u0001".repeat(256);
  const request = {
    reservationId: escapedId,
    grantId: escapedId,
    socketId: escapedId,
    claimId: escapedId,
    batchId: escapedId,
    memberIndex: 99,
    digestVersion: 1,
    semanticDigest,
  };
  expect(AdmitFirstOriginal.allows(request)).toBe(true);
  expect(
    Buffer.byteLength(JSON.stringify(request), "utf8"),
  ).toBeLessThanOrEqual(8 * 1024);

  const result = {
    batchId: escapedId,
    memberIndex: 99,
    stageClaimId: escapedId,
    operationId: "b".repeat(64),
    workerFence: Number.MAX_SAFE_INTEGER,
    digestVersion: 1,
    semanticDigest,
    kind: "historical_admitted",
    sourceClaimId: "c".repeat(64),
    sourceRefId: "d".repeat(64),
    barrier: "settled",
  };
  expect(OriginalMemberResult.allows(result)).toBe(true);
  expect(Buffer.byteLength(JSON.stringify(result), "utf8")).toBeLessThanOrEqual(
    4 * 1024,
  );
});

test("first-original identity fixes absent and empty part tags and hash vectors", () => {
  const base = {
    chat: {
      network: "whatsapp" as const,
      accountId: "acct|🟦",
      conversationId: "会話",
    },
    messageId: 'msg-\n"',
  };
  const absentPart: SourceMessageRef = base;
  const emptyPart: SourceMessageRef = { ...base, partId: "" };
  const absent = firstOriginalIdentity("owner-租户", absentPart, "batch-🧪", 7);
  const empty = firstOriginalIdentity("owner-租户", emptyPart, "batch-🧪", 7);
  expect(absent.keyPayload).toBe(
    '[1,"owner-租户","whatsapp","acct|🟦",null,"会話","msg-\\n\\\"",[0],"first_original",[0]]',
  );
  expect(absent.claimId).toBe(
    "22e63a7ec08b84128d14b11380fb96e1cc66ec06fdda07682f1a9ffd593c169f",
  );
  expect(absent.sourceRefId).toBe(
    "e691e1f34bcc9d2b3bd402cf0207c89d9ddea707d0c28bea4289ff224177087e",
  );
  expect(absent.operationId).toBe(
    "6453f663f5b0a19b42171249a4bd3bc11b442b57eede4a48a7016d2b749c226f",
  );
  expect(empty.keyPayload).toBe(
    '[1,"owner-租户","whatsapp","acct|🟦",null,"会話","msg-\\n\\\"",[1,""],"first_original",[0]]',
  );
  expect(empty.claimId).toBe(
    "f65bea6c593b0873e4788e156c4b552674183fd9a82837e52b0d388543d7fc73",
  );
  expect(empty.sourceRefId).toBe(
    "ad93ad0c2957ec31d52ba68d0028d07b0f3332df23b1391cc725f7c06cc5dbf4",
  );
  expect(empty.claimId).not.toBe(absent.claimId);
  expect(
    firstOriginalIdentity("owner-租户", absentPart, "batch-🧪", 8).operationId,
  ).not.toBe(absent.operationId);
  expect(() =>
    firstOriginalIdentity(
      "owner-租户",
      { ...absentPart, revisionId: "" },
      "batch-🧪",
      7,
    ),
  ).toThrow();
});

test("source instant canonicalization preserves nanoseconds without Date", () => {
  expect(exactOriginalInstant("2026-09-30T08:00:00Z")).toBe(
    "2026-09-30T08:00:00.000000000Z",
  );
  expect(exactOriginalInstant("2026-09-30T08:00:00.1Z")).toBe(
    "2026-09-30T08:00:00.100000000Z",
  );
  expect(exactOriginalInstant("2026-09-30T08:00:00.123456789Z")).toBe(
    "2026-09-30T08:00:00.123456789Z",
  );
  expect(() => exactOriginalInstant("2026-09-30T08:00:00+00:00")).toThrow();
  expect(() => exactOriginalInstant("2026-02-30T08:00:00Z")).toThrow();
});

test("semantic digest fixes text, sub-millisecond time, and reply presence vectors", () => {
  const source: SourceMessageRef = {
    chat: {
      network: "whatsapp",
      accountId: "acct|🟦",
      conversationId: "会話",
    },
    messageId: 'msg-\n"',
    partId: "",
  };
  const member: UploadObservationBody["observations"][number] = {
    kind: "message",
    sequence: "1",
    eventId: "event-1",
    observedAt: "2026-09-30T08:00:02.000000001Z",
    source,
    senderId: "S\n🪁",
    text: "hello \u0001 世界",
    sourceTimestamp: "2026-09-30T08:00:00.000000001Z",
    originalMessageAt: "2026-09-30T08:00:00.000000001Z",
  };
  const absentReply = firstOriginalSemanticDigest("owner-租户", member);
  expect(absentReply).toBe(
    "5407d02e6cd696c6d1a2bce24cdaa47a2100fe5915fa9b3fb0da94093dfafdca",
  );

  const replyWithoutPart = {
    ...member,
    replyTo: {
      chat: {
        network: "instagram" as const,
        accountId: "reply-acct",
        conversationId: "reply-chat",
      },
      messageId: "reply-msg",
    },
  };
  expect(firstOriginalSemanticDigest("owner-租户", replyWithoutPart)).toBe(
    "cc42bf0b168e081d4be9a64841aff836aef82877c2b7598362de1353f3e66c21",
  );
  const replyWithEmptyPart = {
    ...replyWithoutPart,
    replyTo: { ...replyWithoutPart.replyTo, partId: "" },
  };
  expect(firstOriginalSemanticDigest("owner-租户", replyWithEmptyPart)).toBe(
    "e3a09d26308b1a5bc9dd6caaaf9ac0e1389432c0b7861b7542f11d41a9d27eda",
  );
  expect(
    firstOriginalSemanticDigest("owner-租户", replyWithEmptyPart),
  ).not.toBe(absentReply);

  const changedDeviceEvidence = {
    ...member,
    sequence: "987654",
    eventId: "another-device-event",
    observedAt: "2026-09-30T08:00:03.999999999Z",
  };
  expect(firstOriginalSemanticDigest("owner-租户", changedDeviceEvidence)).toBe(
    absentReply,
  );
  const nextNanosecond = {
    ...member,
    sourceTimestamp: "2026-09-30T08:00:00.000000002Z",
    originalMessageAt: "2026-09-30T08:00:00.000000002Z",
  };
  expect(firstOriginalSemanticDigest("owner-租户", nextNanosecond)).toBe(
    "8c4ac6fe17d20daf4493d1fbe5614021d647d5a9f1db39382f609f73c41bd402",
  );
  expect(firstOriginalSemanticDigest("owner-租户", nextNanosecond)).not.toBe(
    absentReply,
  );
  expect(
    firstOriginalSemanticDigest("owner-租户", {
      ...member,
      mediaHandle: "local-media",
    }),
  ).toBeNull();
});
