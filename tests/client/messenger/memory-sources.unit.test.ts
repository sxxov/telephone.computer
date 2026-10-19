import { expect, test } from "bun:test";
import type { MemoryResult } from "../../../packages/client/messenger/src/features/memories/results";
import { SOURCES_SHEET } from "../../../packages/client/messenger/src/features/memories/sources-sheet";
import { chatKeyOf } from "./read-model.support";
import {
  draw,
  env,
  loadSource,
  modifierOf,
  nodes,
  pressable,
  styleOf,
  symbols,
  text,
  useThemeKind,
  logos,
} from "./ui.support";
// After `ui.support`, before any component: the native forms, menus and the router.
import {
  formRows,
  onAndroid,
  onIos,
  rowOf,
  sectionsOf,
} from "./search-native.support";

// The Sources sheet (ui.md 3.8): the platform's own sheet over Search, half
// height or full, whose rows are a native grouped form with no glass.

const SourcesContent = await loadSource(
  "features/memories/components/SourcesContent.tsx",
  "SourcesContent",
);
const SheetClose = await loadSource(
  "features/memories/components/SheetClose.tsx",
  "SheetClose",
);
const SheetHandle = await loadSource("ui/components/Sheet.tsx", "SheetHandle");

const NOW = Date.parse("2026-10-17T12:00:00");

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
];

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

test("Sources is the platform's form sheet with a half and a full height and the grabber, titled in its own bar", () => {
  expect(SOURCES_SHEET).toEqual({
    title: "Sources",
    presentation: "formSheet",
    sheetAllowedDetents: [0.5, 1],
    sheetGrabberVisible: true,
  });
  // No screen drawn as a sheet by hand: no transparent modal, no dim of the screen's own, the bar is shown.
  expect(SOURCES_SHEET.presentation).not.toBe("transparentModal");
  expect(SOURCES_SHEET).not.toHaveProperty("headerShown");
  expect(SOURCES_SHEET).not.toHaveProperty("contentStyle");
});

test("the sheet's bar has the system Close button, which goes back to Search", () => {
  useThemeKind("ios");
  env.native.routes.length = 0;
  const tree = draw(SheetClose, {});
  const [bar] = nodes(tree, "Stack.Toolbar");
  expect(bar?.props.placement).toBe("left");
  const [close] = nodes(tree, "Stack.Toolbar.Button");
  expect(close?.props).toMatchObject({
    icon: "xmark",
    accessibilityLabel: "Close",
  });
  (close?.props.onPress as () => void)();
  expect(env.native.routes).toEqual(["back"]);
});

test("the sheet shows the memory, who owns it, where and when, then the messages it cites, in a grouped form", () => {
  useThemeKind("ios");
  const { tree } = sheet();
  const sections = sectionsOf(tree);
  // The memory, then a group for each cited message; the first says how many, the last carries the note.
  expect(sections.map((section) => section.title)).toEqual([
    "",
    "Cited from 2 messages",
    "",
    "",
  ]);
  expect(sections.map((section) => section.footer)).toEqual([
    "",
    "",
    "present",
    "",
  ]);
  const said = text(tree);
  expect(said).toContain("Ah Ma's clinic check-up is every second Saturday");
  expect(said).toContain("Yours");
  expect(said).toContain("Family Space");
  expect(said).toContain("Delete this memory");
  const footer = nodes(tree, "Section")[2]?.props.footer;
  expect(text(footer)).toBe(
    "Message text stays on the phone it was sent from. Only the memory is shared.",
  );
  // The sheet is the system's: no glass anywhere in it, not on the rows and not around the memory.
  expect(nodes(tree, "GlassView")).toHaveLength(0);
  expect(nodes(tree, "Form")).toHaveLength(1);
});

test("a cited message shows its chat with the avatar, its sender and time, a one-line quote and a row that opens the chat", () => {
  useThemeKind("ios");
  const { tree, calls } = sheet();
  const rows = formRows(tree).map((row) => row.label);
  expect(
    rows.some((label) => label.startsWith("Tan family, Auntie Grace")),
  ).toBe(true);
  expect(nodes(tree, "Text").map(text)).toContain("TF");
  expect(logos(tree)).toEqual(["whatsapp", "whatsapp"]);
  expect(text(tree)).toContain("“Every 2nd Saturday”");
  const quote = nodes(tree, "Text").find(
    (node) => text(node) === "“Every 2nd Saturday”",
  );
  expect(quote?.props.numberOfLines).toBe(1);
  const open = rowOf(tree, "Open in chat");
  open.press?.();
  expect(calls.chat).toBe(1);
  expect(modifierOf(open.node, "disabled").disabled).toBe(false);
});

test("a message that is gone, unchecked, being looked for or another member's says why and offers no chat", () => {
  useThemeKind("ios");
  const says = (display: r<Record<string, unknown>>, sender: string | null) =>
    sheet({
      sources: [{ key: "x", sentAt: "2026-10-12T09:03:00", sender, display }],
    });
  const gone = says({ kind: "deleted" }, null);
  expect(text(gone.tree)).toContain("Deleted from the phone");
  expect(symbols(gone.tree, "info")).toHaveLength(1);
  expect(formRows(gone.tree).map((row) => row.label)).not.toContain(
    "Open in chat",
  );
  expect(text(says({ kind: "unchecked" }, null).tree)).toContain(
    "Could not check this phone",
  );
  expect(text(says({ kind: "checking" }, null).tree)).toContain(
    "Looking on this phone…",
  );
  const other = says({ kind: "other", owner: "Mei" }, "Mei");
  expect(text(other.tree)).toContain("Mei's message — only Mei can open it");
  expect(symbols(other.tree, "lock")).toHaveLength(1);
});

test("only the person's own memory can be deleted: a destructive row, and a shared memory has none", () => {
  useThemeKind("ios");
  const { tree, calls } = sheet();
  const remove = rowOf(tree, "Delete this memory");
  expect(remove.disabled).toBe(false);
  expect(symbols(tree, "trash")[0]?.props.tintColor).toBe(
    env.theme.tokens.destructive,
  );
  // The title is drawn in the destructive token, as the system draws a loss.
  expect(
    JSON.stringify(
      nodes(remove.node, "SwiftText").flatMap(
        (node) => (node.props.modifiers as unknown[] | undefined) ?? [],
      ),
    ),
  ).toContain(JSON.stringify(env.theme.tokens.destructive));
  remove.press?.();
  expect(calls.deleted).toBe(1);
  const shared = sheet({
    memory: memory({
      owner: { kind: "shared", name: "Mei", tenantId: "user-mei" },
    }),
    sources: [
      {
        key: "a",
        sentAt: "2026-10-12T09:03:00",
        sender: "Mei",
        display: { kind: "other", owner: "Mei" },
      },
    ],
  });
  expect(text(shared.tree)).toContain("Shared by Mei");
  expect(formRows(shared.tree).map((row) => row.label)).not.toContain(
    "Delete this memory",
  );
});

test("while a memory is being deleted its row is busy and off, and a failed delete says so under it", () => {
  useThemeKind("ios");
  const deleting = sheet({ step: "deleting" });
  const row = rowOf(deleting.tree, "Delete this memory");
  expect(row.disabled).toBe(true);
  expect(nodes(row.node, "ProgressView")).toHaveLength(1);
  const failed = sheet({ step: "failed" });
  expect(rowOf(failed.tree, "Delete this memory").disabled).toBe(false);
  expect(formRows(failed.tree).map((entry) => entry.label)).toContain(
    "Couldn't delete this memory. Try again.",
  );
});

test("after a delete the sheet says the memory is gone and offers Back to search", () => {
  useThemeKind("ios");
  const { tree, calls } = sheet({ step: "deleted" });
  expect(nodes(tree, "Text").map(text)).toEqual([
    "Memory deleted",
    "It will no longer be used for suggestions.",
  ]);
  expect(nodes(tree, "Form")).toHaveLength(0);
  expect(nodes(tree, "GlassView")).toHaveLength(0);
  (pressable(tree, "Back to search").props.onPress as () => void)();
  expect(calls.back).toBe(1);
});

test("on Android the groups are Material list items on tonal segments, with no glass, and the same actions", () => {
  useThemeKind("android");
  const { tree, calls } = sheet();
  expect(nodes(tree, "GlassView")).toHaveLength(0);
  expect(nodes(tree, "LazyColumn")).toHaveLength(1);
  const labels = formRows(tree).map((row) => row.label);
  expect(labels).toContain("Open in chat");
  expect(labels).toContain("Delete this memory");
  expect(
    labels.some((label) => label.startsWith("Tan family, Auntie Grace")),
  ).toBe(true);
  rowOf(tree, "Open in chat").press?.();
  rowOf(tree, "Delete this memory").press?.();
  expect([calls.chat, calls.deleted]).toEqual([1, 1]);
});

test("the sheet's drag handle is the kit's M3 handle on Android (ffdab153): a 32 by 4 pill in onSurfaceVariant centred in 48 dp, hidden from screen readers; iOS's grabber is the system's", () => {
  useThemeKind("android");
  const tree = draw(SheetHandle, {});
  const [area, pill] = nodes(tree, "View");
  expect(area?.props.accessibilityElementsHidden).toBe(true);
  expect(area?.props.style).toMatchObject({
    height: 48,
    alignItems: "center",
    justifyContent: "center",
  });
  expect(pill?.props.style).toMatchObject({
    width: 32,
    height: 4,
    borderRadius: 2,
    backgroundColor: env.theme.tokens.mutedForeground,
  });
  useThemeKind("ios");
  expect(draw(SheetHandle, {})).toBeNull();
});

test("on Android the memory and the cited message keep a list item's insets, so their text never meets the card's edge (C137, \"spacing\")", () => {
  useThemeKind("android");
  onAndroid();
  const { tree } = sheet();
  const inset = nodes(tree, "View").filter(
    (node) =>
      (node.props.style as { paddingHorizontal?: number } | undefined)
        ?.paddingHorizontal === 16,
  );
  // The heading and the quote of the message that is still on the phone, and the deleted one's line.
  expect(inset.map((node) => text(node))).toEqual([
    expect.stringContaining("Ah Ma's clinic check-up is every second Saturday"),
    "“Every 2nd Saturday”",
    expect.stringContaining("Deleted from the phone"),
  ]);
  for (const node of inset)
    expect(node.props.style).toMatchObject({ paddingVertical: 12 });
  // The memory is the sheet's headline: M3's titleLarge at its own weight.
  const headline = (tree: unknown) =>
    nodes(tree, "Text").find((node) =>
      text(node).startsWith("Ah Ma's clinic check-up"),
    )!;
  expect(styleOf(headline(tree))).toMatchObject({
    fontSize: 22,
    fontWeight: "400",
  });
  onIos();
  useThemeKind("ios");
  expect(styleOf(headline(sheet().tree)).fontWeight).toBe("600");
  // iOS's form rows bring their own insets.
  expect(
    nodes(sheet().tree, "View").some(
      (node) =>
        (node.props.style as { paddingHorizontal?: number } | undefined)
          ?.paddingHorizontal === 16,
    ),
  ).toBe(false);
});
