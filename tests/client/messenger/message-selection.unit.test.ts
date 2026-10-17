import { expect, test } from "bun:test";
import {
  call,
  draw,
  env,
  glyphs,
  loadSource,
  nodes,
  styleOf,
  text,
  useThemeKind,
  type Node,
} from "./conversation.support";
import { announced, onAndroid, onIos } from "./message-menu.support";
import { mount, pressable } from "./ui.support";

const { warmNativeSymbols } =
  await import("../../../packages/client/messenger/src/ui/symbols");
const SelectionBarView = await loadSource(
  "features/conversation/components/SelectionBarView.tsx",
  "SelectionBarView",
);
const RememberRowView = await loadSource(
  "features/conversation/components/RememberRowView.tsx",
  "RememberRowView",
);

// Android's selection mode and what Remember this tells after the menu has
// closed (ui.md 3.3, C132).

const BAR_ICONS = [
  "reply",
  "copy",
  "forwardMessage",
  "memory",
  "kebab",
  "close",
] as const;

async function onAndroidBar(): Promise<void> {
  useThemeKind("android");
  onAndroid();
  await warmNativeSymbols(BAR_ICONS, 24, env.theme.tokens.foreground);
}

const entries = [
  {
    id: "m1",
    text: "Ah Ma's clinic check-up is every second Saturday",
    owner: "yours" as const,
    ownerId: null,
  },
  {
    id: "m2",
    text: "Mei likes tea",
    owner: "shared" as const,
    ownerId: "user-mei",
  },
];

function bar(over: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const tree = draw(SelectionBarView, {
    menu: {
      actions: [
        "reply",
        "forward",
        "copy",
        "select",
        "info",
        "remember",
        "unstar",
      ],
      palette: null,
      memories: null,
      onAction: (action: string) => calls.push(`action ${action}`),
      onReact: () => undefined,
      onRemoveReaction: () => undefined,
      onOpenMemory: (id: string) => calls.push(`open ${id}`),
      onViewAllMemories: () => calls.push("all"),
      ...over,
    },
    end: () => calls.push("end"),
  });
  return { tree, calls };
}

const toolbar = (tree: unknown, placement: string): Node => {
  const found = nodes(tree, "Stack.Toolbar").find(
    (node) => node.props.placement === placement,
  );
  if (found === undefined) throw new Error(`No ${placement} toolbar`);
  return found;
};

const labelsOf = (value: unknown, type: string) =>
  nodes(value, type).map((node) => node.props.accessibilityLabel);

test("the top app bar counts the selection and has Reply, Copy and Forward as actions, in that order", async () => {
  await onAndroidBar();
  const { tree, calls } = bar();
  const [title] = nodes(tree, "Stack.Title");
  expect(title?.props.asChild).toBe(true);
  expect(text(title)).toBe("1 selected");
  const right = toolbar(tree, "right");
  const buttons = nodes(right, "Stack.Toolbar.Button");
  expect(buttons.map((button) => button.props.accessibilityLabel)).toEqual([
    "Reply",
    "Copy",
    "Forward",
  ]);
  // Each is a Material Symbol drawn to an image, which Android's bar takes.
  for (const button of buttons)
    expect(button.props.icon).toMatchObject({ uri: expect.any(String) });
  for (const button of buttons) call(button, "onPress");
  expect(calls).toEqual(["action reply", "action copy", "action forward"]);
  onIos();
});

test("the rest are in the overflow menu, as text items in the menu's order, and an action ends the selection through the menu", async () => {
  await onAndroidBar();
  const { tree, calls } = bar();
  const right = toolbar(tree, "right");
  const menus = nodes(right, "Stack.Toolbar.Menu");
  expect(menus.map((menu) => menu.props.accessibilityLabel)).toEqual([
    "More actions",
  ]);
  const items = nodes(menus[0], "Stack.Toolbar.MenuAction");
  expect(items.map((item) => text(item))).toEqual([
    "Select",
    "Message info",
    "Remember this",
    "Unstar",
  ]);
  for (const item of items) call(item, "onPress");
  expect(calls).toEqual([
    "action select",
    "action info",
    "action remember",
    "action unstar",
  ]);
  // Everything fits on the bar: no overflow menu.
  const fits = bar({ actions: ["reply", "copy"] });
  expect(nodes(toolbar(fits.tree, "right"), "Stack.Toolbar.Menu")).toHaveLength(
    0,
  );
  onIos();
});

test("a Memories action opens a menu of the message's memories, each with its owner, and a row for all of them", async () => {
  await onAndroidBar();
  const { tree, calls } = bar({ memories: { entries, count: 5 } });
  const menus = nodes(toolbar(tree, "right"), "Stack.Toolbar.Menu");
  expect(menus.map((menu) => menu.props.accessibilityLabel)).toEqual([
    "Memories",
    "More actions",
  ]);
  const [memories] = menus;
  expect(memories?.props.title).toBe("Memories");
  const items = nodes(memories, "Stack.Toolbar.MenuAction");
  expect(items.map((item) => text(item))).toEqual([
    "Ah Ma's clinic check-up is every second Saturday · Yours",
    "Mei likes tea · Shared",
    "View all message memories…",
  ]);
  for (const item of items) call(item, "onPress");
  expect(calls).toEqual(["open m1", "open m2", "all"]);
  // Every memory listed: no row for the rest. None: no menu.
  const all = bar({ memories: { entries, count: 2 } });
  expect(
    nodes(
      nodes(toolbar(all.tree, "right"), "Stack.Toolbar.Menu")[0],
      "Stack.Toolbar.MenuAction",
    ),
  ).toHaveLength(2);
  expect(
    labelsOf(toolbar(bar().tree, "right"), "Stack.Toolbar.Menu"),
  ).not.toContain("Memories");
  onIos();
});

test("the close button takes the place of the back arrow and ends the selection", async () => {
  await onAndroidBar();
  const { tree, calls } = bar();
  const [close] = nodes(toolbar(tree, "left"), "Stack.Toolbar.Button");
  expect(close?.props.accessibilityLabel).toBe("Cancel selection");
  call(close!, "onPress");
  expect(calls).toEqual(["end"]);
  // A message with nothing to offer still has the bar, to end the selection.
  const bare = bar({ actions: [], memories: null });
  expect(
    nodes(toolbar(bare.tree, "right"), "Stack.Toolbar.Button"),
  ).toHaveLength(0);
  expect(
    nodes(toolbar(bare.tree, "left"), "Stack.Toolbar.Button"),
  ).toHaveLength(1);
  onIos();
});

test("a bar item is left out until its symbol is drawn, and drawn again with it", () => {
  useThemeKind("android-dark");
  onAndroid();
  // The dark label colour has no symbols drawn yet.
  const { tree } = bar();
  expect(nodes(toolbar(tree, "right"), "Stack.Toolbar.Button")).toHaveLength(0);
  expect(nodes(toolbar(tree, "left"), "Stack.Toolbar.Button")).toHaveLength(0);
  onIos();
});

// What Remember this tells after the menu closes.

function notice(
  row: r<Record<string, unknown>>,
  space: string | null = "Family",
  kind: "ios" | "android" = "ios",
) {
  const calls: string[] = [];
  useThemeKind(kind);
  if (kind === "ios") onIos();
  else onAndroid();
  const props = {
    row,
    space,
    bottom: 96,
    onRemember: () => calls.push("remember"),
    onUndo: (memoryId: string) => calls.push(`undo ${memoryId}`),
  };
  return { props, calls, tree: draw(RememberRowView, props) };
}

test("on iOS a saved memory is a short notice above the composer with a Check and Undo, which takes that memory back", () => {
  const { tree, calls } = notice({
    kind: "saved",
    memoryId: "memory-1",
    undoFailed: false,
  });
  expect(text(tree)).toContain("Saved to Family memories");
  expect(glyphs(tree)).toContain("check");
  expect(nodes(tree, "GlassView")).toHaveLength(1);
  // It rests just above the composer, centred, over the timeline.
  const [place] = nodes(tree, "View");
  expect(styleOf(place!)).toMatchObject({
    position: "absolute",
    bottom: 96,
    alignItems: "center",
  });
  const undo = pressable(tree, "Undo remember this");
  expect(text(undo)).toBe("Undo");
  // Undo is a whole 44 pt touch target, however short its word.
  expect(styleOf(undo)).toMatchObject({ minWidth: 44, height: 44 });
  call(undo, "onPress");
  expect(calls).toEqual(["undo memory-1"]);
  // A chat in no Space saves to the user's own memories.
  expect(
    text(
      notice({ kind: "saved", memoryId: "m", undoFailed: false }, null).tree,
    ),
  ).toContain("Saved to your memories");
  onIos();
});

test("on iOS the notice is announced to VoiceOver when it appears and when its words change", () => {
  announced.length = 0;
  const { props } = notice({ kind: "saving" });
  const shown = mount(RememberRowView, props);
  shown.flush();
  expect(announced).toEqual(["Saving to Family memories…"]);
  // The same words drawn again are not announced again.
  shown.update(props);
  shown.flush();
  expect(announced).toHaveLength(1);
  shown.update({
    ...props,
    row: { kind: "saved", memoryId: "memory-1", undoFailed: false },
  });
  shown.flush();
  expect(announced).toEqual([
    "Saving to Family memories…",
    "Saved to Family memories",
  ]);
  shown.unmount();
  onIos();
});

test("while saving the notice tells the wait with no Undo, since nothing exists to take back", () => {
  for (const kind of ["saving", "undoing", "nothing"]) {
    const { tree } = notice({ kind });
    expect(nodes(tree, "Pressable")).toHaveLength(0);
    expect(
      nodes(tree, "View").some(
        (node) => node.props.accessibilityLiveRegion === "polite",
      ),
    ).toBe(true);
  }
  expect(text(notice({ kind: "saving" }).tree)).toContain(
    "Saving to Family memories…",
  );
  expect(text(notice({ kind: "nothing" }).tree)).toContain(
    "Nothing to remember in this message",
  );
});

test("a failed request says why and can be asked again, and a failed Undo can be tried again", () => {
  const failed = notice({
    kind: "failed",
    text: "Too many saves are waiting. Try again soon",
  });
  expect(text(failed.tree)).toContain("Too many saves are waiting");
  call(pressable(failed.tree, "Try again"), "onPress");
  expect(failed.calls).toEqual(["remember"]);
  const stuck = notice({
    kind: "saved",
    memoryId: "memory-1",
    undoFailed: true,
  });
  expect(text(stuck.tree)).toContain("Couldn't undo. Try again");
  call(pressable(stuck.tree, "Try again"), "onPress");
  expect(stuck.calls).toEqual(["undo memory-1"]);
});

test("a message not asked about has no notice", () => {
  expect(
    draw(RememberRowView, {
      row: { kind: "idle" },
      space: null,
      bottom: 0,
      onRemember: () => undefined,
      onUndo: () => undefined,
    }),
  ).toBeNull();
});

/** What a snackbar host was asked to show, and how the person answered it. */
async function snackbar(
  row: r<Record<string, unknown>>,
  answer: "actionPerformed" | "dismissed",
) {
  const { props, calls } = notice(row, "Family", "android");
  const shown = mount(RememberRowView, props);
  const host = nodes(shown.tree, "SnackbarHost")[0]!;
  const asked: unknown[] = [];
  (host.props.ref as { current: unknown }).current = {
    showSnackbar: (options: unknown) => {
      asked.push(options);
      return Promise.resolve(answer);
    },
  };
  shown.flush();
  await Promise.resolve();
  await Promise.resolve();
  return { asked, calls, shown, host };
}

test("on Android a saved memory is a Material snackbar with Undo, and Undo takes that memory back", async () => {
  const saved = await snackbar(
    { kind: "saved", memoryId: "memory-1", undoFailed: false },
    "actionPerformed",
  );
  expect(saved.asked).toEqual([
    {
      message: "Saved to Family memories",
      actionLabel: "Undo",
      duration: "long",
    },
  ]);
  expect(saved.calls).toEqual(["undo memory-1"]);
  // The host sits above the composer and takes no touch of its own where no snackbar is shown.
  const [host] = nodes(saved.shown.tree, "ComposeHost");
  expect(styleOf(host!)).toMatchObject({ position: "absolute", bottom: 96 });
  expect(host?.props.pointerEvents).toBe("box-none");
  // Letting it go by does nothing.
  const gone = await snackbar(
    { kind: "saved", memoryId: "memory-1", undoFailed: false },
    "dismissed",
  );
  expect(gone.calls).toEqual([]);
  onIos();
});

test("the Android snackbar tells an outcome, never the wait, and offers Try again after a failure", async () => {
  for (const kind of ["saving", "undoing"]) {
    expect((await snackbar({ kind }, "dismissed")).asked).toEqual([]);
  }
  const nothing = await snackbar({ kind: "nothing" }, "dismissed");
  expect(nothing.asked).toEqual([
    { message: "Nothing to remember in this message", duration: "long" },
  ]);
  const failed = await snackbar(
    { kind: "failed", text: "Couldn't save. Try again" },
    "actionPerformed",
  );
  expect(failed.asked).toEqual([
    {
      message: "Couldn't save. Try again",
      actionLabel: "Try again",
      duration: "long",
    },
  ]);
  expect(failed.calls).toEqual(["remember"]);
  onIos();
});
