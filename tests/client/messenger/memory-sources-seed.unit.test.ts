import { expect, test } from "bun:test";
import type { MemoryResult } from "../../../packages/client/messenger/src/features/memories/results";
import {
  heldMemoryFor,
  holdMemoryForSources,
  memoryToShow,
} from "../../../packages/client/messenger/src/features/memories/sources-seed";
import { searchNavigation } from "../../../packages/client/messenger/src/features/search/navigation";

function memory(id: string, text: string): MemoryResult {
  return {
    id,
    text,
    owner: { kind: "own" },
    chat: { chatKey: "chat-1", network: "whatsapp", title: "Project Falcon" },
    at: "2026-10-01T00:00:00.000Z",
    spaceName: null,
    citations: [],
    replacedBy: null,
  };
}

test("the sheet draws the memory Search holds until the read answers, then the read's answer, even an empty one", () => {
  const seed = memory("m1", "Aisha prefers the early lunch");
  const read = memory("m1", "Aisha prefers an early lunch");
  // Before the answer: the seed stands in, and the read wins as soon as it is there.
  expect(memoryToShow(false, null, seed)).toBe(seed);
  expect(memoryToShow(false, read, seed)).toBe(read);
  expect(memoryToShow(true, read, seed)).toBe(read);
  // A memory the answer says is not to be shown (invalidated, no longer available) is not shown from the seed.
  expect(memoryToShow(true, null, seed)).toBeNull();
  expect(memoryToShow(false, null, null)).toBeNull();
});

test("Search holds the memory it opens, and only that memory is handed to its sheet", () => {
  const pushed: unknown[] = [];
  const navigation = searchNavigation(
    {
      back: () => undefined,
      push: (target: unknown) => pushed.push(target),
      dismissTo: () => undefined,
    },
    { blur: () => undefined },
    false,
  );
  const opened = memory("m2", "Mum needs the kids at five");
  navigation.openSources(opened);
  expect(pushed).toHaveLength(1);
  expect(heldMemoryFor("m2")).toBe(opened);
  expect(heldMemoryFor("another")).toBeNull();
  holdMemoryForSources(memory("m3", "Another"));
  expect(heldMemoryFor("m2")).toBeNull();
});
