import { expect, test } from "bun:test";

import {
  AcceptedPaidChatTerminal,
  LookupIngestTerminal,
  LookupIngestTerminalResult,
  MAX_OBSERVED_READ_BYTES,
  ReadCommonSuggestion,
  ReadCommonSuggestionResult,
  type LookupIngestTerminal as Lookup,
} from "../../packages/contracts/src/observed-work.js";
import type { SourceMessageRef } from "../../packages/contracts/src/source.js";

const localId = "0123456789abcdef0123456789abcdef0123456789abcdef";
const digest = "a".repeat(64);
const chat = {
  network: "whatsapp",
  accountId: "account-a",
  conversationId: "chat-a",
} as const;
const source: SourceMessageRef = {
  chat,
  messageId: "message-a",
  partId: "part-a",
};
const readRequest = {
  groupId: "group-a",
  ownerConnectionId: "owner-a",
  source,
};
const lookup: Lookup = {
  registrationId: "registration-a",
  sourceLinkId: "source-link-a",
  ownerConnectionId: "owner-a",
  localConnectionId: localId,
  connectionGeneration: "fedcba9876543210fedcba9876543210fedcba9876543210",
  linkEpoch: "abcdef0123456789abcdef0123456789abcdef0123456789",
  batchId: "batch-a",
  windowId: "7",
  windowIdentityDigest: digest,
  bodySha256: "b".repeat(64),
};
const terminal = {
  version: 1,
  kind: "committed",
  disposition: "complete_for_job",
  historyCoverage: "local_partial",
  lookupDigest: "c".repeat(64),
  bindingDigest: "d".repeat(64),
  observationCount: 1,
  memberDigest: "e".repeat(64),
  candidateId: "f".repeat(64),
  candidateDigest: "0".repeat(64),
  acceptanceId: "1".repeat(64),
  acceptanceDigest: "2".repeat(64),
  acceptedAt: "2026-10-03T01:02:03.123Z",
} as const;

test("common suggestion request preserves tagged part and revision identity", () => {
  const absentPart = { chat, messageId: "message-a" };
  const emptyPart = { ...absentPart, partId: "" };
  expect(
    ReadCommonSuggestion.allows({ ...readRequest, source: absentPart }),
  ).toBe(true);
  expect(
    ReadCommonSuggestion.allows({ ...readRequest, source: emptyPart }),
  ).toBe(true);
  const parsedAbsent = ReadCommonSuggestion.assert({
    ...readRequest,
    source: absentPart,
  });
  const parsedEmpty = ReadCommonSuggestion.assert({
    ...readRequest,
    source: emptyPart,
  });
  expect("partId" in parsedAbsent.source).toBe(false);
  expect(parsedEmpty.source.partId).toBe("");
  expect(
    ReadCommonSuggestion.allows({
      ...readRequest,
      source: { ...absentPart, revisionId: "revision-a" },
    }),
  ).toBe(true);
  expect(
    ReadCommonSuggestion.allows({
      ...readRequest,
      source: { ...absentPart, revisionId: "" },
    }),
  ).toBe(false);
  expect(
    ReadCommonSuggestion.allows({ ...readRequest, targetKey: "client-key" }),
  ).toBe(false);
  expect(ReadCommonSuggestion.allows({ ...readRequest, groupId: "" })).toBe(
    false,
  );
});

test("common suggestion result echoes a bounded request with strict outcomes", () => {
  const ready = {
    request: readRequest,
    kind: "ready",
    suggestionId: "suggestion-a",
    text: "A concise reply suggestion.",
  };
  expect(ReadCommonSuggestionResult.allows(ready)).toBe(true);
  expect(ReadCommonSuggestionResult.allows({ ...ready, extra: true })).toBe(
    false,
  );
  expect(
    ReadCommonSuggestionResult.allows({
      request: readRequest,
      kind: "missing",
    }),
  ).toBe(true);
  expect(
    ReadCommonSuggestionResult.allows({
      request: readRequest,
      kind: "unavailable",
    }),
  ).toBe(true);
  expect(
    ReadCommonSuggestionResult.allows({
      request: readRequest,
      kind: "not_authorized",
    }),
  ).toBe(true);
  expect(
    ReadCommonSuggestionResult.allows({
      request: readRequest,
      kind: "pending",
    }),
  ).toBe(false);
  expect(
    ReadCommonSuggestionResult.allows({
      request: readRequest,
      kind: "ready",
      suggestionId: "suggestion-a",
      text: "x".repeat(MAX_OBSERVED_READ_BYTES),
    }),
  ).toBe(false);
});

test("terminal lookup validates exact identities and signed-64-bit window IDs", () => {
  expect(LookupIngestTerminal.allows(lookup)).toBe(true);
  expect(
    LookupIngestTerminal.allows({
      ...lookup,
      localConnectionId: "a".repeat(48),
    }),
  ).toBe(true);
  expect(
    LookupIngestTerminal.allows({
      ...lookup,
      connectionGeneration: "A".repeat(48),
    }),
  ).toBe(false);
  expect(
    LookupIngestTerminal.allows({
      ...lookup,
      linkEpoch: `${lookup.linkEpoch.slice(0, 47)}g`,
    }),
  ).toBe(false);
  expect(
    LookupIngestTerminal.allows({
      ...lookup,
      windowId: "9223372036854775807",
    }),
  ).toBe(true);
  expect(
    LookupIngestTerminal.allows({
      ...lookup,
      windowId: "9223372036854775808",
    }),
  ).toBe(false);
  expect(LookupIngestTerminal.allows({ ...lookup, windowId: "07" })).toBe(
    false,
  );
  expect(
    LookupIngestTerminal.allows({ ...lookup, bodySha256: "A".repeat(64) }),
  ).toBe(false);
  expect(LookupIngestTerminal.allows({ ...lookup, extra: true })).toBe(false);
});

test("compact committed terminal has exact disposition and separate coverage", () => {
  expect(AcceptedPaidChatTerminal.allows(terminal)).toBe(true);
  expect(LookupIngestTerminalResult.allows(terminal)).toBe(true);
  expect(
    AcceptedPaidChatTerminal.allows({
      ...terminal,
      historyCoverage: "complete",
    }),
  ).toBe(false);
  expect(
    AcceptedPaidChatTerminal.allows({
      ...terminal,
      disposition: "unsupported",
    }),
  ).toBe(false);
  expect(
    AcceptedPaidChatTerminal.allows({ ...terminal, observationCount: 0 }),
  ).toBe(false);
  expect(
    AcceptedPaidChatTerminal.allows({ ...terminal, observationCount: 101 }),
  ).toBe(false);
  expect(
    AcceptedPaidChatTerminal.allows({
      ...terminal,
      acceptedAt: "2026-10-03T01:02:03.000000001Z",
    }),
  ).toBe(false);
  expect(
    AcceptedPaidChatTerminal.allows({
      ...terminal,
      acceptedAt: "2026-10-03T01:02:03+00:00",
    }),
  ).toBe(false);
  expect(
    AcceptedPaidChatTerminal.allows({
      ...terminal,
      acceptedAt: "2026-02-30T01:02:03.123Z",
    }),
  ).toBe(false);
  expect(AcceptedPaidChatTerminal.allows({ ...terminal, surprise: true })).toBe(
    false,
  );

  for (const kind of ["pending", "conflict", "not_authorized", "unavailable"])
    expect(
      LookupIngestTerminalResult.allows({
        kind,
        batchId: lookup.batchId,
        bodySha256: lookup.bodySha256,
      }),
    ).toBe(true);
  expect(
    LookupIngestTerminalResult.allows({
      kind: "pending",
      batchId: lookup.batchId,
    }),
  ).toBe(false);
});

test("maximum valid request IDs fit a compact terminal and UTF-8 bounds stay enforced", () => {
  const unicode = "界".repeat(256);
  const oversizedRead = {
    groupId: unicode,
    ownerConnectionId: unicode,
    source: {
      chat: {
        network: "whatsapp",
        accountId: unicode,
        realmId: unicode,
        conversationId: unicode,
      },
      messageId: unicode,
      partId: unicode,
      revisionId: unicode,
    },
  };
  expect(ReadCommonSuggestion.allows(oversizedRead)).toBe(false);
  expect(
    ReadCommonSuggestion.allows({
      groupId: "团队",
      ownerConnectionId: "所有者",
      source: {
        chat: { ...chat, accountId: "帐户" },
        messageId: "消息🪁",
        partId: "媒体📷",
        revisionId: "版本一",
      },
    }),
  ).toBe(true);

  const maximumLookup: Lookup = {
    ...lookup,
    registrationId: unicode,
    sourceLinkId: unicode,
    ownerConnectionId: unicode,
    batchId: unicode,
    windowId: "9223372036854775807",
  };
  expect(LookupIngestTerminal.allows(maximumLookup)).toBe(true);
  expect(AcceptedPaidChatTerminal.allows(terminal)).toBe(true);
  expect(
    new TextEncoder().encode(JSON.stringify(terminal)).byteLength,
  ).toBeLessThan(MAX_OBSERVED_READ_BYTES);

  const maxText = {
    request: readRequest,
    kind: "ready",
    suggestionId: "suggestion-a",
    text: "界".repeat(256),
  };
  expect(ReadCommonSuggestionResult.allows(maxText)).toBe(true);
});
