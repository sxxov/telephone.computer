import { expect, test } from "bun:test";

import {
  GroupSuggestionTarget,
  MAX_SUGGESTION_TEXT_LENGTH,
  ReplyabilityClassification,
  SuggestionState,
  type SuggestionState as SuggestionStateValue,
} from "../../packages/contracts/src/suggestions";

const target = {
  groupId: "paid-group-1",
  source: {
    chat: {
      network: "whatsapp",
      accountId: "account-1",
      conversationId: "conversation-1",
    },
    messageId: "message-1",
    revisionId: "rev-1",
  },
};

test("suggestion target is group-owned and uses canonical source identity", () => {
  expect(GroupSuggestionTarget.allows(target)).toBe(true);
  expect(GroupSuggestionTarget.allows({ ...target, groupId: "" })).toBe(false);
  expect(GroupSuggestionTarget.allows({ ...target, tenantId: "owner" })).toBe(
    false,
  );
  expect(
    GroupSuggestionTarget.allows({
      ...target,
      source: { ...target.source, connectionId: "local-alias" },
    }),
  ).toBe(false);
});

test("replyability classification cannot supply a date-window timestamp", () => {
  const classification = {
    sourceRefId: "source-ref-1",
    classificationRevision: "classifier-1",
    replyable: true,
  };
  expect(ReplyabilityClassification.allows(classification)).toBe(true);
  expect(
    ReplyabilityClassification.allows({
      ...classification,
      sourceTimestamp: "2026-09-30T00:00:00.000Z",
    }),
  ).toBe(false);
});

test("suggestion states reject unbounded text and unknown outcomes", () => {
  const ready: SuggestionStateValue = SuggestionState.assert({
    kind: "ready",
    target,
    suggestionId: "suggestion-1",
    text: "Hello",
  });
  if (ready.kind === "ready") {
    expect(ready.text).toBe("Hello");
  }

  expect(
    SuggestionState.allows({
      kind: "ready",
      target,
      suggestionId: "suggestion-1",
      text: "x".repeat(MAX_SUGGESTION_TEXT_LENGTH + 1),
    }),
  ).toBe(false);
  expect(
    SuggestionState.allows({ kind: "pending", target, requestId: "req-1" }),
  ).toBe(true);
  expect(
    SuggestionState.allows({
      kind: "context_required",
      target,
      requestId: "req-1",
    }),
  ).toBe(true);
  expect(
    SuggestionState.allows({ kind: "unavailable", target, retryable: true }),
  ).toBe(true);
  expect(SuggestionState.allows({ kind: "unknown", target })).toBe(false);
});
