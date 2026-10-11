import { expect, test } from "bun:test";

import type { LocalConnectorEvent } from "@common/contracts/connector";
import type { SourceMessageRef } from "@common/contracts/source";
import { sourcePartKey } from "@common/contracts/source";
import { groupExplicitReplies } from "../../../packages/client/messenger/src/data/reply-groups.js";

type MessageEvent = Extract<LocalConnectorEvent, { kind: "message" }>;

function source(
  messageId: string,
  chat: r<SourceMessageRef["chat"]> = {
    network: "whatsapp",
    accountId: "account-a",
    conversationId: "chat-a",
  },
  partId?: string,
): SourceMessageRef {
  return {
    chat,
    messageId,
    ...(partId === undefined ? {} : { partId }),
  };
}

function message(
  sequence: string,
  messageSource: r<SourceMessageRef>,
  replyTo?: r<SourceMessageRef>,
): MessageEvent {
  return {
    version: 1,
    kind: "message",
    sequence,
    eventId: `event-${sequence}`,
    connectionId: "connection-a",
    generation: "generation-a",
    source: messageSource,
    senderId: "sender-a",
    sourceTimestamp: "2026-09-29T00:00:00.000Z",
    text: `message-${sequence}`,
    ...(replyTo === undefined ? {} : { replyTo }),
  };
}

function change(
  sequence: string,
  messageSource: r<SourceMessageRef>,
  changeKind: "edit" | "delete",
): LocalConnectorEvent {
  return {
    version: 1,
    kind: "message_changed",
    sequence,
    eventId: `event-${sequence}`,
    connectionId: "connection-a",
    generation: "generation-a",
    source: messageSource,
    change: changeKind,
  };
}

test("non-WhatsApp matches exact parts and distinguishes absent from empty part", () => {
  const instagramChat = {
    network: "instagram" as const,
    accountId: "account-a",
    conversationId: "chat-a",
  };
  const absentTarget = source("target", instagramChat);
  const emptyPartTarget = source("target", instagramChat, "");
  const absentReply = message(
    "2",
    source("reply-a", instagramChat),
    absentTarget,
  );
  const emptyPartReply = message(
    "3",
    source("reply-b", instagramChat),
    emptyPartTarget,
  );
  const groups = groupExplicitReplies([
    message("1", absentTarget),
    message("4", emptyPartTarget),
    absentReply,
    emptyPartReply,
  ]);

  expect(groups.byTarget.get(sourcePartKey(absentTarget))).toEqual([
    absentReply,
  ]);
  expect(groups.byTarget.get(sourcePartKey(emptyPartTarget))).toEqual([
    emptyPartReply,
  ]);
  expect(groups.matchedSequences).toEqual(new Set(["2", "3"]));
  expect(groups.unresolvedSequences.size).toBe(0);
});

test("WhatsApp omitted quote part resolves a unique empty-part target under its actual key", () => {
  const target = source("quoted", undefined, "");
  const reply = message("2", source("reply"), source("quoted"));
  const groups = groupExplicitReplies([message("1", target), reply]);

  expect(groups.byTarget.get(sourcePartKey(target))).toEqual([reply]);
  expect(groups.byTarget.has(sourcePartKey(source("quoted")))).toBe(false);
  expect(groups.matchedSequences).toEqual(new Set(["2"]));
  expect(groups.unresolvedSequences.size).toBe(0);
  expect(reply.replyTo?.partId).toBeUndefined();
});

test("WhatsApp omitted quote part resolves one unique nonempty target part", () => {
  const target = source("quoted", undefined, "image-1");
  const reply = message("2", source("reply"), source("quoted"));
  const groups = groupExplicitReplies([message("1", target), reply]);

  expect(groups.byTarget.get(sourcePartKey(target))).toEqual([reply]);
  expect(groups.byTarget.has(sourcePartKey(source("quoted")))).toBe(false);
  expect(groups.matchedSequences).toEqual(new Set(["2"]));
  expect(groups.unresolvedSequences.size).toBe(0);
});

test("WhatsApp omitted quote part stays unresolved when target has multiple parts", () => {
  const emptyPart = source("quoted", undefined, "");
  const imagePart = source("quoted", undefined, "image-1");
  const reply = message("3", source("reply"), source("quoted"));
  const groups = groupExplicitReplies([
    message("1", emptyPart),
    message("2", imagePart),
    reply,
  ]);

  expect(groups.matchedSequences.size).toBe(0);
  expect(groups.unresolvedSequences).toEqual(new Set(["3"]));
  expect(groups.byTarget.size).toBe(0);
});

test("WhatsApp explicit quote part keeps exact matching among multipart targets", () => {
  const emptyPart = source("quoted", undefined, "");
  const imagePart = source("quoted", undefined, "image-1");
  const reply = message("3", source("reply"), imagePart);
  const groups = groupExplicitReplies([
    message("1", emptyPart),
    message("2", imagePart),
    reply,
  ]);

  expect(groups.byTarget.get(sourcePartKey(imagePart))).toEqual([reply]);
  expect(groups.matchedSequences).toEqual(new Set(["3"]));
  expect(groups.unresolvedSequences.size).toBe(0);
});

test("preserves reply observation order when target is elsewhere in the page", () => {
  const target = source("target");
  const laterReply = message("3", source("reply-b"), target);
  const earlierReply = message("2", source("reply-a"), target);
  const groups = groupExplicitReplies([
    laterReply,
    message("1", target),
    earlierReply,
  ]);

  expect(groups.byTarget.values().next().value).toEqual([
    laterReply,
    earlierReply,
  ]);
});

test("does not match a missing target or duplicate target observations", () => {
  const absent = message("1", source("reply-a"), source("missing"));
  const target = source("duplicate");
  const ambiguous = message("4", source("reply-b"), target);
  const groups = groupExplicitReplies([
    absent,
    message("2", target),
    message("3", target),
    ambiguous,
  ]);

  expect(groups.matchedSequences.size).toBe(0);
  expect(groups.unresolvedSequences).toEqual(new Set(["1", "4"]));
  expect(groups.byTarget.size).toBe(0);
});

test("marks self-target links unresolved", () => {
  const same = source("self");
  const selfReply = message("1", same, same);
  const groups = groupExplicitReplies([selfReply]);

  expect(groups.unresolvedSequences).toEqual(new Set(["1"]));
  expect(groups.matchedSequences.size).toBe(0);
});

test("source identity prevents cross account, chat, and realm links", () => {
  const base = {
    network: "whatsapp" as const,
    accountId: "account-a",
    conversationId: "chat-a",
  };
  const target = source("remote-target", base);
  const otherTargets: SourceMessageRef[] = [
    source("remote-target", { ...base, accountId: "account-b" }),
    source("remote-target", { ...base, conversationId: "chat-b" }),
    source("remote-target", { ...base, realmId: "realm-b" }),
  ];
  const crossReplies = otherTargets.map(
    (otherTarget: r<SourceMessageRef>, index) =>
      message(String(index + 2), source(`reply-${index}`), otherTarget),
  );
  const groups = groupExplicitReplies([message("1", target), ...crossReplies]);

  expect(groups.matchedSequences.size).toBe(0);
  expect(groups.unresolvedSequences).toEqual(new Set(["2", "3", "4"]));
  expect(groups.byTarget.size).toBe(0);
});

test("edits and deletes neither become reply edges nor duplicate targets", () => {
  const target = source("target");
  const reply = message("3", source("reply"), target);
  const groups = groupExplicitReplies([
    change("1", target, "edit"),
    change("2", source("other"), "delete"),
    reply,
  ]);

  expect(groups.byTarget.size).toBe(0);
  expect(groups.matchedSequences.size).toBe(0);
  expect(groups.unresolvedSequences).toEqual(new Set(["3"]));
});
