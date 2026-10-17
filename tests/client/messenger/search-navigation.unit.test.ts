import { expect, test } from "bun:test";
import type { MemoryResult } from "../../../packages/client/messenger/src/features/memories/results";
import type { SearchRow } from "../../../packages/client/messenger/src/features/search/merge";
import { searchNavigation } from "../../../packages/client/messenger/src/features/search/navigation";

// Where Search's controls lead, and that the native search bar lets go of the keyboard before the next screen draws.

function fakes() {
  const calls: string[] = [];
  const router = {
    back: () => calls.push("back"),
    push: (href: unknown) => calls.push(`push ${JSON.stringify(href)}`),
    dismissTo: (href: unknown) =>
      calls.push(`dismissTo ${JSON.stringify(href)}`),
  };
  const bar = { blur: () => calls.push("blur") };
  return { calls, router, bar };
}

const MEMORY = {
  id: "memory-1",
  owner: { kind: "own" },
} as unknown as MemoryResult;
const ROW = {
  match: { chatKey: "chat-1" },
  network: "whatsapp",
} as unknown as SearchRow;

test("opening a memory's sources blurs the search bar first, then opens the sheet for the memory", () => {
  const { calls, router, bar } = fakes();
  searchNavigation(router, bar, false).openSources(MEMORY);
  expect(calls).toEqual([
    "blur",
    `push ${JSON.stringify({
      pathname: "/memories/sources",
      params: { memoryId: "memory-1" },
    })}`,
  ]);
});

test("another member's memory names its owner in the route", () => {
  const { calls, router, bar } = fakes();
  const shared = {
    id: "memory-2",
    owner: { kind: "shared", tenantId: "tenant-9", name: "Grace" },
  } as unknown as MemoryResult;
  searchNavigation(router, bar, false).openSources(shared);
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
  searchNavigation(all.router, all.bar, false).openMessage(ROW);
  expect(all.calls).toEqual(["blur", `push ${target}`]);
  const scoped = fakes();
  searchNavigation(scoped.router, scoped.bar, true).openMessage(ROW);
  expect(scoped.calls).toEqual(["blur", `dismissTo ${target}`]);
});

test("closing Search goes back", () => {
  const { calls, router, bar } = fakes();
  searchNavigation(router, bar, false).close();
  expect(calls).toEqual(["back"]);
});
