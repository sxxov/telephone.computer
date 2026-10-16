import { expect, test } from "bun:test";
import type { MemoryResult } from "../../../packages/client/messenger/src/features/memories/results";
import type { SearchRow } from "../../../packages/client/messenger/src/features/search/merge";
import { searchNavigation } from "../../../packages/client/messenger/src/features/search/navigation";

// Where the Search sheet's controls lead, and that the keyboard goes away before the next screen draws.

function fakes() {
  const calls: string[] = [];
  const router = {
    back: () => calls.push("back"),
    push: (href: unknown) => calls.push(`push ${JSON.stringify(href)}`),
    dismissTo: (href: unknown) =>
      calls.push(`dismissTo ${JSON.stringify(href)}`),
  };
  const keyboard = { dismiss: () => calls.push("keyboard") };
  return { calls, router, keyboard };
}

const MEMORY = {
  id: "memory-1",
  owner: { kind: "own" },
} as unknown as MemoryResult;
const ROW = {
  match: { chatKey: "chat-1" },
  network: "whatsapp",
} as unknown as SearchRow;

test("opening a memory's sources puts the keyboard away first, then opens the sheet for the memory", () => {
  const { calls, router, keyboard } = fakes();
  searchNavigation(router, keyboard, false).openSources(MEMORY);
  expect(calls).toEqual([
    "keyboard",
    `push ${JSON.stringify({
      pathname: "/memories/sources",
      params: { memoryId: "memory-1" },
    })}`,
  ]);
});

test("another member's memory names its owner in the route", () => {
  const { calls, router, keyboard } = fakes();
  const shared = {
    id: "memory-2",
    owner: { kind: "shared", tenantId: "tenant-9", name: "Grace" },
  } as unknown as MemoryResult;
  searchNavigation(router, keyboard, false).openSources(shared);
  expect(calls[1]).toBe(
    `push ${JSON.stringify({
      pathname: "/memories/sources",
      params: { memoryId: "memory-2", owner: "tenant-9" },
    })}`,
  );
});

test("a message opens its chat above the results, or returns to the chat a one-chat search came from", () => {
  const target = JSON.stringify({
    pathname: "/chats/[chatKey]",
    params: { chatKey: "chat-1", network: "whatsapp" },
  });
  const all = fakes();
  searchNavigation(all.router, all.keyboard, false).openMessage(ROW);
  expect(all.calls).toEqual(["keyboard", `push ${target}`]);
  const scoped = fakes();
  searchNavigation(scoped.router, scoped.keyboard, true).openMessage(ROW);
  expect(scoped.calls).toEqual(["keyboard", `dismissTo ${target}`]);
});

test("closing the sheet goes back", () => {
  const { calls, router, keyboard } = fakes();
  searchNavigation(router, keyboard, false).close();
  expect(calls).toEqual(["back"]);
});
