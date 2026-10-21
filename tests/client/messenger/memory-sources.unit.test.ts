import { expect, test } from "bun:test";
import type { MemoryResult } from "../../../packages/client/messenger/src/features/memories/results";
import { SOURCES_SHEET } from "../../../packages/client/messenger/src/features/memories/sources-sheet";
import {
  sourcesItems,
  type SourcesItem,
} from "../../../packages/client/messenger/src/features/memories/sources-items";
import { chatKeyOf } from "./read-model.support";
import {
  decorations,
  draw,
  env,
  everyNode,
  loadSource,
  logos,
  nodes,
  pressable,
  styleOf,
  symbols,
  text,
  useThemeKind,
  type Node,
} from "./ui.support";
import "./ui-list.support";

// The Sources sheet (ui.md 3.8) on the kit (UL-22): the platform's own sheet
// over Search on `SheetScreen`, its list of groups lighter than the sheet.
// What each item says and does; the kit's tests pin how the parts look.

const SourcesContent = await loadSource(
  "features/memories/components/SourcesContent.tsx",
  "SourcesContent",
);
const SheetClose = await loadSource(
  "features/memories/components/SheetClose.tsx",
  "SheetClose",
);

const NOW = Date.parse("2026-10-17T12:00:00");
const STAYS_ON_PHONE =
  "Message text stays on the phone it was sent from. Only the memory is shared.";
const DAY = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
}).format(new Date("2026-10-12T09:00:00"));

function memory(over: r<Partial<MemoryResult>> = {}): MemoryResult {
  return {
    id: "m1",
    text: "Ah Ma's clinic check-up is every second Saturday",
    owner: { kind: "own" },
    chat: { chatKey: chatKeyOf(1), network: "whatsapp", title: "Tan family" },
    at: "2026-10-12T09:00:00",
    spaceName: "Family",
    citations: [
      { sourceMessageId: "a", sentAt: "2026-10-12T09:03:00" },
      { sourceMessageId: "b", sentAt: "2026-09-28T06:20:00" },
    ],
    replacedBy: null,
    ...over,
  };
}

const ENTRIES = [
  {
    key: "a",
    sentAt: "2026-10-12T09:03:00",
    sender: "Auntie Grace",
    display: {
      kind: "present",
      message: { senderId: "g", snippet: "Every 2nd Saturday" },
    },
  },
  {
    key: "b",
    sentAt: "2026-09-28T06:20:00",
    sender: null,
    display: { kind: "deleted" },
  },
] as const;

/** The sheet's content for a memory, with what its presses did. */
function sheet(over: r<Record<string, unknown>> = {}) {
  const calls = { deleted: 0, back: 0, chat: 0 };
  const tree = draw(SourcesContent, {
    memory: memory(),
    sources: ENTRIES,
    step: "idle",
    now: NOW,
    onOpenInChat: () => {
      calls.chat += 1;
    },
    onDelete: () => {
      calls.deleted += 1;
    },
    onBackToSearch: () => {
      calls.back += 1;
    },
    ...over,
  });
  return { tree, calls };
}

const words = (tree: unknown) => everyNode(tree).map(text);
const kinds = (items: readonly r<SourcesItem>[]) =>
  items.map((item) => (item.kind === "header" ? `# ${item.title}` : item.kind));

test("Sources is the platform's form sheet with a half and a full height and the grabber, titled Sources", () => {
  expect(SOURCES_SHEET).toEqual({
    title: "Sources",
    presentation: "formSheet",
    sheetAllowedDetents: [0.5, 1],
    sheetGrabberVisible: true,
  });
  expect(SOURCES_SHEET.presentation).not.toBe("transparentModal");
});

test("the sheet's bar has the system Close button, which goes back to Search", () => {
  useThemeKind("ios");
  env.native.routes.length = 0;
  const tree = draw(SheetClose, {});
  const [bar] = nodes(tree, "Stack.Toolbar");
  expect(bar?.props.placement).toBe("left");
  const [close] = nodes(tree, "Stack.Toolbar.Button");
  expect(close?.props.accessibilityLabel).toBe("Close");
  (close?.props.onPress as () => void)();
  expect(env.native.routes).toEqual(["back"]);
});

test("the list: the memory as its own group, Cited from, a group for each cited message, where text stays, then Delete for the person's own memory", () => {
  const own = sourcesItems(memory(), ENTRIES, "idle", NOW);
  expect(kinds(own)).toEqual([
    "memory",
    "# Cited from 2 messages",
    "chat",
    "quote",
    "open",
    "chat",
    "absent",
    "footer",
    "delete",
  ]);
  const [top] = own;
  expect(top).toMatchObject({
    memory: {
      text: "Ah Ma's clinic check-up is every second Saturday",
      owner: "Yours",
      source: { title: `Family Space · ${DAY}` },
    },
  });
  // Each cited message is a group of its own: its rows know their place in it.
  const segments = own
    .filter((item) => "segment" in item)
    .map((item) => ("segment" in item ? item.segment : null));
  expect(segments).toEqual([
    { index: 0, count: 3 },
    { index: 1, count: 3 },
    { index: 2, count: 3 },
    { index: 0, count: 2 },
    { index: 1, count: 2 },
    { index: 0, count: 1 },
  ]);
  expect(own.find((item) => item.kind === "footer")).toMatchObject({
    text: STAYS_ON_PHONE,
  });
  const shared = sourcesItems(
    memory({ owner: { kind: "shared", name: "Mei", tenantId: "t-mei" } }),
    [
      {
        key: "a",
        sentAt: "2026-10-12T09:03:00",
        sender: "Mei",
        display: { kind: "other", owner: "Mei" },
      },
    ],
    "idle",
    NOW,
  );
  expect(kinds(shared)).toEqual([
    "memory",
    "# Cited from 2 messages",
    "chat",
    "absent",
    "footer",
  ]);
});

test("a cited message shows its chat with the avatar and network, its sender and time, a one-line quote and Open in chat", () => {
  for (const kind of ["ios", "android"] as const) {
    useThemeKind(kind);
    const { tree, calls } = sheet();
    const said = words(tree);
    expect(said).toContain("Ah Ma's clinic check-up is every second Saturday");
    expect(said).toContain("Yours");
    expect(said).toContain("Cited from 2 messages");
    expect(said).toContain("“Every 2nd Saturday”");
    expect(said.some((line) => line.startsWith("Auntie Grace · "))).toBe(true);
    expect(logos(tree)).toEqual(["whatsapp", "whatsapp"]);
    (pressable(tree, "Open in chat").props.onPress as () => void)();
    expect(calls.chat).toBe(1);
    expect(said).toContain(STAYS_ON_PHONE);
    expect(decorations(tree)).toEqual([]);
  }
});

test("a message that is gone, unchecked, being looked for or another member's says why with its glyph, and offers no chat", () => {
  useThemeKind("ios");
  const says = (display: r<Record<string, unknown>>) =>
    sheet({
      sources: [{ key: "a", sentAt: ENTRIES[0].sentAt, sender: null, display }],
    }).tree;
  const gone = says({ kind: "deleted" });
  expect(words(gone)).toContain("Deleted from the phone");
  expect(symbols(gone, "info").length).toBeGreaterThan(0);
  expect(() => pressable(gone, "Open in chat")).toThrow();
  expect(words(says({ kind: "unchecked" }))).toContain(
    "Could not check this phone",
  );
  expect(words(says({ kind: "checking" }))).toContain("Looking on this phone…");
  const other = says({ kind: "other", owner: "Mei" });
  expect(words(other)).toContain("Mei's message — only Mei can open it");
  expect(symbols(other, "lock").length).toBeGreaterThan(0);
});

test("only the person's own memory can be deleted: a destructive row that asks first; while deleting it is off, and a failed delete says so", () => {
  useThemeKind("ios");
  const { tree, calls } = sheet();
  const remove = pressable(tree, "Delete this memory");
  (remove.props.onPress as () => void)();
  expect(calls.deleted).toBe(1);
  const title = nodes(tree, "Text").find(
    (node: r<Node>) => text(node) === "Delete this memory",
  );
  expect(styleOf(title!).color).toBe(env.theme.color.status.destructive);
  const shared = sheet({
    memory: memory({ owner: { kind: "shared", name: "Mei", tenantId: "t" } }),
  });
  expect(words(shared.tree)).toContain("Shared by Mei");
  expect(words(shared.tree)).not.toContain("Delete this memory");
  const deleting = sheet({ step: "deleting" });
  expect(pressable(deleting.tree, "Delete this memory").props.disabled).toBe(
    true,
  );
  const failed = sheet({ step: "failed" });
  expect(words(failed.tree)).toContain(
    "Couldn't delete this memory. Try again.",
  );
});

test("after a delete the sheet says the memory is gone and offers Back to search", () => {
  useThemeKind("ios");
  const { tree, calls } = sheet({ step: "deleted" });
  expect(words(tree)).toContain("Memory deleted");
  expect(words(tree)).toContain("It will no longer be used for suggestions.");
  expect(nodes(tree, "FlashList")).toHaveLength(0);
  const back = everyNode(tree).find(
    (node) =>
      typeof node.props.onPress === "function" &&
      text(node) === "Back to search",
  );
  (back?.props.onPress as () => void)();
  expect(calls.back).toBe(1);
});
