import { expect, test } from "bun:test";

import { DraftStore } from "../../messenger/src/data/drafts.js";

const chat = {
  network: "whatsapp" as const,
  accountId: "account-a",
  conversationId: "chat-a",
};

test("one owner-chat draft survives group switches and rejects late refinement", () => {
  const drafts = new DraftStore();
  expect(drafts.beginRefinement("owner-a", chat)).toBeNull();
  drafts.selectGroup("owner-a", chat, "group-a");
  drafts.setText("owner-a", chat, "I can make it");
  const staleText = drafts.beginRefinement("owner-a", chat);
  if (staleText === null) throw new Error("Refinement ticket missing");
  drafts.setText("owner-a", chat, "I can make it tomorrow");
  expect(drafts.applyRefinement(staleText, "Outdated model text")).toBeNull();

  const staleGroup = drafts.beginRefinement("owner-a", chat);
  if (staleGroup === null) throw new Error("Refinement ticket missing");
  drafts.selectGroup("owner-a", chat, "group-b");
  drafts.selectGroup("owner-a", chat, "group-a");
  expect(drafts.applyRefinement(staleGroup, "Outdated group text")).toBeNull();
  expect(drafts.read("owner-a", chat).text).toBe("I can make it tomorrow");

  const current = drafts.beginRefinement("owner-a", chat);
  if (current === null) throw new Error("Current refinement ticket missing");
  expect(drafts.applyRefinement(current, "Revised answer")?.text).toBe(
    "Revised answer",
  );
  expect(drafts.read("owner-b", chat).text).toBe("");
  expect(
    drafts.read("owner-a", { ...chat, conversationId: "chat-b" }).text,
  ).toBe("");
});

test("suggestion acceptance rejects typing and an A-to-B-to-A view switch", () => {
  const drafts = new DraftStore();
  expect(drafts.beginSuggestion("owner-a", chat)).toBeNull();
  drafts.selectGroup("owner-a", chat, "group-a");

  const staleTyping = drafts.beginSuggestion("owner-a", chat);
  if (staleTyping === null) throw new Error("Suggestion ticket missing");
  drafts.setText("owner-a", chat, "User kept typing");
  expect(drafts.applySuggestion(staleTyping, "Late suggestion")).toBeNull();

  const staleView = drafts.beginSuggestion("owner-a", chat);
  if (staleView === null) throw new Error("Suggestion ticket missing");
  drafts.selectGroup("owner-a", chat, "group-b");
  drafts.selectGroup("owner-a", chat, "group-a");
  expect(drafts.applySuggestion(staleView, "Late group suggestion")).toBeNull();

  const current = drafts.beginSuggestion("owner-a", chat);
  if (current === null) throw new Error("Current suggestion ticket missing");
  expect(drafts.applySuggestion(current, "Accepted suggestion")?.text).toBe(
    "Accepted suggestion",
  );
  expect(drafts.read("owner-a", chat).revision).toBe(2);
});
