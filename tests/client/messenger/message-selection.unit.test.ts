import { afterEach, expect, test } from "bun:test";
import {
  call,
  draw,
  env,
  loadSource,
  nodes,
  styleOf,
  text,
  useThemeKind,
  type Node,
} from "./conversation.support";
import { modifierOf, modifiersOf, mount } from "./ui.support";
import { warmRoles } from "./ui-glyph.support";
import { kitModule } from "./ui-kit.support";

const SelectionBarView = await loadSource(
  "features/conversation/components/SelectionBarView.tsx",
  "SelectionBarView",
);
const useSnackbarAboveComposer = (await loadSource(
  "features/conversation/remember-notice.ts",
  "useSnackbarAboveComposer",
)) as unknown as (bottom: number) => void;
const useSelectionEnded = (await loadSource(
  "features/conversation/use-selection-ended.ts",
  "useSelectionEnded",
)) as unknown as (selecting: boolean, onEnded: () => void) => void;
const useRememberSnackbar = (await loadSource(
  "features/conversation/remember-notice.ts",
  "useRememberSnackbar",
)) as unknown as (input: r<Record<string, unknown>>) => void;
const overlays = await kitModule("overlays/index.ts");
const SnackbarHost = overlays.SnackbarHost as (props: r<object>) => unknown;
const snackbar = overlays.snackbar as {
  notify: (text: string) => void;
};
const { snackbarSlot } = (await kitModule("overlays/snackbar.ts")) as {
  snackbarSlot: { clear: () => void };
};

// Android's selection mode (the kit's SelectionBar over the feature's actions)
// and what Remember this tells after the menu has closed, on the app's
// snackbar (ui.md 3.3, C132, C137, DC-14).

const BAR_ICONS = [
  "reply",
  "copy",
  "forwardMessage",
  "memory",
  "memories",
  "selectText",
  "info",
  "star",
  "more",
  "check",
  "close",
] as const;

/** The platform a component that reads `Platform.OS` sees; the theme is the test's own (`useThemeKind`). */
const onIos = () => {
  env.system.os = "ios";
};

async function onAndroidBar(): Promise<void> {
  useThemeKind("android");
  env.system.os = "android";
  await warmRoles(BAR_ICONS, env.theme.color.text.primary);
}

afterEach(() => {
  onIos();
  // The snackbar service keeps the last message until a host takes it.
  snackbarSlot.clear();
});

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

function barProps(over: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  return {
    calls,
    props: {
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
    },
  };
}

function bar(over: r<Record<string, unknown>> = {}) {
  const { calls, props } = barProps(over);
  return { tree: draw(SelectionBarView, props), calls };
}

const toolbar = (tree: unknown, placement: string): Node => {
  const found = nodes(tree, "Stack.Toolbar").find(
    (node) => node.props.placement === placement,
  );
  if (found === undefined) throw new Error(`No ${placement} toolbar`);
  return found;
};

/** The options the bar gave its route: its title, and that it replaces the back arrow. */
const routeOptions = (tree: unknown): Record<string, unknown> =>
  nodes(tree, "Stack.Screen")[0]?.props.options as Record<string, unknown>;

const buttonLabels = (value: unknown) =>
  nodes(value, "Stack.Toolbar.Button").map(
    (button) => button.props.accessibilityLabel,
  );

/** The overflow menu's button label, as TalkBack says it. */
const menuLabelsOf = (value: unknown) =>
  nodes(value, "MenuButtonView").map((menu) => menu.props.description);

test("the top app bar counts the selection on one line and has Copy, Forward and Remember this as actions, in that order (C137)", async () => {
  await onAndroidBar();
  const { calls, props } = barProps({
    actions: ["reply", "forward", "copy", "select", "info", "remember"],
  });
  const mounted = mount(SelectionBarView, props);
  // The number alone, as the bar's title; it replaces the back arrow and the swipe back.
  expect(routeOptions(mounted.tree)).toMatchObject({
    headerTitle: "1",
    headerBackVisible: false,
    gestureEnabled: false,
  });
  // The bar draws its glyphs to images the first time it shows them, and then draws again with them.
  mounted.flush();
  await Bun.sleep(0);
  mounted.flush();
  const buttons = nodes(toolbar(mounted.tree, "right"), "Stack.Toolbar.Button");
  expect(buttons.map((button) => button.props.accessibilityLabel)).toEqual([
    "Copy",
    "Forward",
    "Remember this",
  ]);
  // Remember this is the kit's cloud, and Reply is not on the bar.
  expect(
    buttons.map(
      (button) =>
        String((button.props.icon as { uri: string }).uri).split(":")[0],
    ),
  ).toEqual(["content_copy", "forward", "cloud"]);
  for (const button of buttons) call(button, "onPress");
  expect(calls).toEqual(["action copy", "action forward", "action remember"]);
  mounted.unmount();
});

test("the rest are in the overflow menu, Reply first, then Select text (the owner's \"what is Select?\"), in the menu's order, and an action ends the selection through the menu", async () => {
  await onAndroidBar();
  const { tree, calls } = bar();
  const right = toolbar(tree, "right");
  // Compose's own expressive menu, not the router's nor a drawn one.
  expect(nodes(right, "Stack.Toolbar.Menu")).toHaveLength(0);
  expect(menuLabelsOf(right)).toEqual(["More actions"]);
  const [menu] = nodes(right, "MenuButtonView");
  const items = menu!.props.items as { key: string; label: string }[];
  expect(items.map((item) => item.label)).toEqual([
    "Reply",
    "Select text",
    "Message info",
    "Unstar",
  ]);
  const choose = menu!.props.onItemChosen as (event: unknown) => void;
  for (const item of items) choose({ nativeEvent: { key: item.key } });
  expect(calls).toEqual([
    "action reply",
    "action select",
    "action info",
    "action unstar",
  ]);
  // Everything fits on the bar: no overflow menu.
  const fits = bar({ actions: ["forward", "copy"] });
  expect(nodes(toolbar(fits.tree, "right"), "MenuButtonView")).toHaveLength(0);
});

test("the Memories action opens the message's memories in their bottom sheet, and shows only for a message with memories", async () => {
  await onAndroidBar();
  const { tree, calls } = bar({ memories: { entries, count: 5 } });
  const right = toolbar(tree, "right");
  // A button, not a menu (C137: the memories are a drawer now), after the other actions.
  expect(menuLabelsOf(right)).toEqual(["More actions"]);
  expect(buttonLabels(right)).toEqual([
    "Copy",
    "Forward",
    "Remember this",
    "Memories",
  ]);
  const memories = nodes(right, "Stack.Toolbar.Button").find(
    (button) => button.props.accessibilityLabel === "Memories",
  );
  call(memories!, "onPress");
  expect(calls).toEqual(["memories"]);
  expect(buttonLabels(toolbar(bar().tree, "right"))).not.toContain("Memories");
});

test("no two actions of the selection bar share a glyph: Remember this keeps the cloud, Memories is a stack of them (C145, T15)", async () => {
  const { barActions } =
    await import("../../../packages/client/messenger/src/features/conversation/context-items");
  const { props } = barProps({ memories: { entries, count: 5 } });
  const icons = barActions(props.menu as never).map((action) => action.icon);
  expect(icons).toContain("memory");
  expect(icons).toContain("memories");
  expect(new Set(icons).size).toBe(icons.length);
});

/** The glyphs named Close on the bar's leading side, as Android's bar draws them. */
const closeGlyphs = (tree: unknown) =>
  nodes(toolbar(tree, "left"), "Box").filter((node) =>
    modifiersOf(node).some(
      (modifier) =>
        modifier.$type === "semantics" &&
        modifier.contentDescription === "Close",
    ),
  );

test("the close button takes the place of the back arrow and ends the selection, and so does Back", async () => {
  await onAndroidBar();
  const { tree, calls } = bar();
  // Android draws the close where the system back sits: a glyph named Close (useBarActions).
  const [close] = closeGlyphs(tree);
  (modifierOf(close!, "clickable").eventListener as () => void)();
  expect(calls).toEqual(["end"]);
  // The system's Back leaves the selection, not the chat, and the press is handled.
  const mounted = mount(SelectionBarView, barProps().props);
  mounted.flush();
  const back = env.native.back.at(-1);
  expect(back?.()).toBe(true);
  mounted.unmount();
  expect(env.native.back).not.toContain(back);
  // A message with nothing to offer still has the bar, to end the selection.
  const bare = bar({ actions: [], memories: null });
  expect(buttonLabels(toolbar(bare.tree, "right"))).toEqual([]);
  expect(closeGlyphs(bare.tree)).toHaveLength(1);
});

test("a bar item is left out until its symbol is drawn, and drawn again with it", () => {
  useThemeKind("android-dark");
  env.system.os = "android";
  // The dark label colour has no symbols drawn yet.
  const { tree } = bar();
  expect(buttonLabels(toolbar(tree, "right"))).toEqual([]);
  // Not even the close button: the bar has no left side until its X is drawn.
  expect(buttonLabels(tree)).toEqual([]);
});

// What Remember this tells after the menu closes: the outcome, on the snackbar.

const saved = { kind: "saved", memoryId: "memory-1", undoFailed: false };

/** A component that tells a row on the snackbar, as the conversation's notice does. */
const Probe = (props: r<Record<string, unknown>>) => {
  useRememberSnackbar(props);
  return null;
};

/** The snackbar host on iOS, and the hook that tells the row on it. */
function notice(
  row: r<Record<string, unknown>>,
  space: string | null = "Family",
) {
  useThemeKind("ios");
  onIos();
  const calls: string[] = [];
  const host = mount(SnackbarHost as never, {});
  host.flush();
  const props = {
    row,
    space,
    onRemember: () => calls.push("remember"),
    onUndo: (memoryId: string) => calls.push(`undo ${memoryId}`),
  };
  const probe = mount(Probe, props);
  probe.flush();
  host.flush();
  return { calls, host, probe, props };
}

const pressed = (host: r<{ tree: unknown }>, label: string) => {
  const action = nodes(host.tree, "Pressable").find(
    (node) => text(node) === label,
  );
  if (action === undefined) throw new Error(`No ${label} on the snackbar`);
  call(action, "onPress");
};

test("a saved memory is a snackbar with its words and Undo, and Undo takes that memory back", () => {
  const { host, calls } = notice(saved);
  expect(text(host.tree)).toContain("Saved to Family memories");
  // A screen reader hears it when it appears.
  expect(env.native.announced).toContain("Saved to Family memories");
  pressed(host, "Undo");
  expect(calls).toEqual(["undo memory-1"]);
  // A chat in no Space saves to the user's own memories.
  snackbarSlot.clear();
  expect(text(notice(saved, null).host.tree)).toContain(
    "Saved to your memories",
  );
});

test("the snackbar tells an outcome, never the wait: nothing while saving or undoing", () => {
  for (const kind of ["saving", "undoing", "idle"]) {
    expect(notice({ kind }).host.tree).toBeNull();
    snackbarSlot.clear();
  }
  const nothing = notice({ kind: "nothing" });
  expect(text(nothing.host.tree)).toContain(
    "Nothing to remember in this message",
  );
  // Nothing to take back or ask again: no action.
  expect(nodes(nothing.host.tree, "Pressable")).toHaveLength(0);
});

test("a failed request says why and can be asked again, and a failed Undo can be tried again", () => {
  const failed = notice({
    kind: "failed",
    text: "Too many saves are waiting. Try again soon",
  });
  expect(text(failed.host.tree)).toContain("Too many saves are waiting");
  pressed(failed.host, "Try again");
  expect(failed.calls).toEqual(["remember"]);
  snackbarSlot.clear();
  const stuck = notice({ ...saved, undoFailed: true });
  expect(text(stuck.host.tree)).toContain("Couldn't undo. Try again");
  pressed(stuck.host, "Try again");
  expect(stuck.calls).toEqual(["undo memory-1"]);
});

test("the same outcome is told once, and a changed one is told again", () => {
  const first = notice(saved);
  // Gone by itself or by a press; the row is drawn again with the same words.
  snackbarSlot.clear();
  first.host.flush();
  first.probe.update(first.props);
  first.probe.flush();
  first.host.flush();
  expect(first.host.tree).toBeNull();
  first.probe.update({
    ...first.props,
    row: { kind: "failed", text: "Couldn't save. Try again" },
  });
  first.probe.flush();
  first.host.flush();
  expect(text(first.host.tree)).toContain("Couldn't save. Try again");
});

test("a selection that ends, whichever way, tells the conversation to draw its own bar again; one that never began tells nothing (AD5-10)", () => {
  const ended: string[] = [];
  const probe = (props: r<Record<string, unknown>>) => {
    useSelectionEnded(props.selecting as boolean, () => ended.push("ended"));
    return null;
  };
  // A reaction, the close button or an action ends the selection while the bar stays mounted: it goes off.
  const first = mount(probe, { selecting: false });
  first.flush();
  first.update({ selecting: true });
  first.flush();
  expect(ended).toEqual([]);
  first.update({ selecting: false });
  first.flush();
  expect(ended).toEqual(["ended"]);
  // The screen leaving while a message is selected ends it too.
  ended.length = 0;
  const second = mount(probe, { selecting: true });
  second.flush();
  second.unmount();
  expect(ended).toEqual(["ended"]);
  // No selection, no news: iOS never selects.
  ended.length = 0;
  const idle = mount(probe, { selecting: false });
  idle.flush();
  idle.unmount();
  expect(ended).toEqual([]);
});

test("while the conversation is up the snackbar rests above its composer, and drops again when the chat goes", () => {
  useThemeKind("ios");
  onIos();
  const host = mount(SnackbarHost as never, {});
  host.flush();
  const above = (props: r<Record<string, unknown>>) => {
    useSnackbarAboveComposer(props.bottom as number);
    return null;
  };
  const notice = mount(above, { bottom: 150 });
  notice.flush();
  snackbar.notify("Saved");
  host.flush();
  const rest = () => styleOf(nodes(host.tree, "Animated.View")[0]!).bottom;
  expect(rest()).toBe(150);
  notice.unmount();
  host.flush();
  expect(rest()).toBe(env.insets.bottom);
  snackbarSlot.clear();
});

test("a screen opened over the conversation takes the snackbar down to its own bottom edge, and the chat gives it back on its return (AD5-5)", () => {
  useThemeKind("ios");
  onIos();
  const host = mount(SnackbarHost as never, {});
  host.flush();
  const above = (props: r<Record<string, unknown>>) => {
    useSnackbarAboveComposer(props.bottom as number);
    return null;
  };
  const notice = mount(above, { bottom: 150 });
  notice.flush();
  snackbar.notify("Saved");
  host.flush();
  const rest = () => styleOf(nodes(host.tree, "Animated.View")[0]!).bottom;
  expect(rest()).toBe(150);
  // Another screen opens over the chat: it stays mounted underneath, composer and all.
  env.native.focused = false;
  notice.update({ bottom: 150 });
  notice.flush();
  host.flush();
  expect(rest()).toBe(env.insets.bottom);
  env.native.focused = true;
  notice.update({ bottom: 150 });
  notice.flush();
  host.flush();
  expect(rest()).toBe(150);
  notice.unmount();
  snackbarSlot.clear();
});

/** Android's snackbar host with a Compose host that answers `answer` to what it is asked to show. */
async function androidNotice(
  row: r<Record<string, unknown>>,
  answer: "actionPerformed" | "dismissed",
) {
  useThemeKind("android");
  env.system.os = "android";
  const calls: string[] = [];
  const asked: unknown[] = [];
  const host = mount(SnackbarHost as never, {});
  host.flush();
  // The host binds `showSnackbar` once Compose has composed it.
  const [compose] = nodes(host.tree, "SnackbarHost");
  (compose!.props.ref as { current: unknown }).current = {
    showSnackbar: (options: unknown) => {
      asked.push(options);
      return Promise.resolve(answer);
    },
  };
  call(nodes(host.tree, "ComposeHost")[0]!, "onLayoutContent", {
    nativeEvent: { width: 360, height: 72 },
  });
  host.flush();
  const probe = mount(Probe, {
    row,
    space: "Family",
    onRemember: () => calls.push("remember"),
    onUndo: (memoryId: string) => calls.push(`undo ${memoryId}`),
  });
  probe.flush();
  host.flush();
  await Promise.resolve();
  await Promise.resolve();
  return { asked, calls };
}

test("on Android a saved memory is Material's snackbar with Undo, and Undo takes that memory back", async () => {
  const done = await androidNotice(saved, "actionPerformed");
  expect(done.asked).toEqual([
    {
      message: "Saved to Family memories",
      actionLabel: "Undo",
      duration: "long",
    },
  ]);
  expect(done.calls).toEqual(["undo memory-1"]);
  snackbarSlot.clear();
  // Letting it go by does nothing.
  const gone = await androidNotice(saved, "dismissed");
  expect(gone.calls).toEqual([]);
});

test("on Android the snackbar tells an outcome, never the wait, and offers Try again after a failure", async () => {
  for (const kind of ["saving", "undoing"]) {
    expect((await androidNotice({ kind }, "dismissed")).asked).toEqual([]);
    snackbarSlot.clear();
  }
  const nothing = await androidNotice({ kind: "nothing" }, "dismissed");
  expect(nothing.asked).toEqual([
    { message: "Nothing to remember in this message", duration: "long" },
  ]);
  snackbarSlot.clear();
  const failed = await androidNotice(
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
});
