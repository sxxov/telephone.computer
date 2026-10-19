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
// closed (ui.md 3.3, C132, C137).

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
      onShowMemories: () => calls.push("memories"),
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

test("the top app bar counts the selection on one line and has Copy, Forward and Remember this as actions, in that order (C137)", async () => {
  await onAndroidBar();
  const calls: string[] = [];
  const props = {
    menu: {
      actions: ["reply", "forward", "copy", "select", "info", "remember"],
      palette: null,
      memories: null,
      onAction: (action: string) => calls.push(`action ${action}`),
      onReact: () => undefined,
      onRemoveReaction: () => undefined,
      onOpenMemory: () => undefined,
      onViewAllMemories: () => undefined,
      onShowMemories: () => undefined,
    },
    end: () => undefined,
  };
  const mounted = mount(SelectionBarView, props);
  const [title] = nodes(mounted.tree, "Stack.Title");
  expect(title?.props.asChild).toBe(true);
  // The number alone, never wrapping at the largest text.
  expect(text(title)).toBe("1");
  expect(nodes(title, "Text")[0]?.props.numberOfLines).toBe(1);
  // The contextual top app bar's title: M3's titleLarge, as the small top app bar's.
  expect(styleOf(nodes(title, "Text")[0]!)).toMatchObject({
    fontSize: 22,
    lineHeight: 28,
  });
  // Remember this's cloud (the kit's `remember`) is drawn the first time the bar shows it.
  mounted.flush();
  await Bun.sleep(0);
  mounted.flush();
  const buttons = nodes(toolbar(mounted.tree, "right"), "Stack.Toolbar.Button");
  expect(buttons.map((button) => button.props.accessibilityLabel)).toEqual([
    "Copy",
    "Forward",
    "Remember this",
  ]);
  // Each is a Material Symbol drawn to an image, which Android's bar takes; Remember this is a cloud, and Reply is not on the bar.
  expect(
    buttons.map(
      (button) =>
        String((button.props.icon as { uri: string }).uri).split(":")[0],
    ),
  ).toEqual(["content_copy", "forward", "cloud"]);
  for (const button of buttons) call(button, "onPress");
  expect(calls).toEqual(["action copy", "action forward", "action remember"]);
  mounted.unmount();
  onIos();
});

/** The overflow menu's button label, from its semantics. */
const menuLabelsOf = (value: unknown) =>
  nodes(value, "ComposeDropdownMenu").map(
    (menu) =>
      (
        nodes(menu, "IconButton")[0]?.props.modifiers as
          { contentDescription?: string }[] | undefined
      )?.find((modifier) => modifier.contentDescription !== undefined)
        ?.contentDescription,
  );

test("the rest are in the overflow menu, Reply first, then Select text (the owner's \"what is Select?\"), in the menu's order, and an action ends the selection through the menu", async () => {
  await onAndroidBar();
  const { tree, calls } = bar();
  const right = toolbar(tree, "right");
  // The kit's M3 Expressive menu, not the router's (DR-13).
  expect(nodes(right, "Stack.Toolbar.Menu")).toHaveLength(0);
  expect(menuLabelsOf(right)).toEqual(["More actions"]);
  const items = nodes(right, "ComposeMenuItem");
  expect(items.map((item) => text(item))).toEqual([
    "Reply",
    "Select text",
    "Message info",
    "Unstar",
  ]);
  for (const item of items) call(item, "onClick");
  expect(calls).toEqual([
    "action reply",
    "action select",
    "action info",
    "action unstar",
  ]);
  // Everything fits on the bar: no overflow menu.
  const fits = bar({ actions: ["forward", "copy"] });
  expect(
    nodes(toolbar(fits.tree, "right"), "ComposeDropdownMenu"),
  ).toHaveLength(0);
  onIos();
});

test("the Memories action opens the message's memories in their bottom sheet, and shows only for a message with memories", async () => {
  await onAndroidBar();
  const { tree, calls } = bar({ memories: { entries, count: 5 } });
  const right = toolbar(tree, "right");
  // A button, not a menu (C137: the memories are a drawer now).
  expect(menuLabelsOf(right)).toEqual(["More actions"]);
  const memories = nodes(right, "Stack.Toolbar.Button").find(
    (button) => button.props.accessibilityLabel === "Memories",
  );
  call(memories!, "onPress");
  expect(calls).toEqual(["memories"]);
  expect(
    labelsOf(toolbar(bar().tree, "right"), "Stack.Toolbar.Button"),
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

test("on iOS a saved memory is a short notice above the composer, its words and Undo with no mark (as on Android), and Undo takes that memory back", () => {
  const { tree, calls } = notice({
    kind: "saved",
    memoryId: "memory-1",
    undoFailed: false,
  });
  expect(text(tree)).toContain("Saved to Family memories");
  expect(glyphs(tree)).toEqual([]);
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
  // M3's inverse surface, which is the neutral accent, as the kit's Snackbar draws it.
  const [look] = nodes(saved.host, "ComposeSnackbar");
  expect(look?.props).toMatchObject({
    containerColor: env.theme.tokens.primary,
    contentColor: env.theme.tokens.primaryForeground,
    actionContentColor: env.theme.tokens.primaryForeground,
  });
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
