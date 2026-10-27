import { expect, test } from "bun:test";
import {
  dialogsOf,
  draw,
  env,
  modifierOf,
  modifiersOf,
  mount,
  nodes,
  render,
  styleOf,
  text,
  useThemeKind,
  type Component,
  type Node,
} from "./ui.support";
import { warmRoles } from "./ui-glyph.support";
import { kitModule, noop, words } from "./ui-kit.support";
import { keyboard } from "./ui-motion.support";
import { NOTICE } from "../../../packages/client/messenger/src/ui/theme/notice";
import { DRAG_HANDLE } from "../../../packages/client/messenger/src/ui/theme/expressive";

// The overlays' rules (UL-14, ui-library.md §7.5): one menu on each platform
// (the system menu, the Material module's), the message long press on the
// shadowless iOS preview, a native popover, one sheet with the modal scrim at
// every height (§0 R-9), and the dialog and snackbar services drawn by hosts
// mounted once.

const overlays = await kitModule("overlays/index.ts");
const controls = await kitModule("controls/index.ts");
const Menu = overlays.Menu as Component;
const ContextMenu = overlays.ContextMenu as Component;
const InfoPopover = overlays.InfoPopover as Component;
const Sheet = overlays.Sheet as Component;
const DialogHost = overlays.DialogHost as Component;
const SnackbarHost = overlays.SnackbarHost as Component;
const IconButton = controls.IconButton as Component;
const { snackbarSlot } = (await kitModule("overlays/snackbar.ts")) as {
  snackbarSlot: { clear: () => void };
};

type Choose = (options: r<Record<string, unknown>>) => Promise<string | null>;
type Notify = (
  text: string,
  options?: r<{ action?: { label: string; onPress: () => void } }>,
) => void;
const dialogs = overlays.dialogs as { choose: Choose };
const snackbar = overlays.snackbar as {
  notify: Notify;
  liftAbove: (height: number) => () => void;
};

const ITEMS = [
  { key: "mute", label: "Mute", icon: "mute", group: "chat" },
  { key: "star", label: "Star", icon: "star", group: "chat" },
  { key: "off", label: "Archive", icon: "copy", disabled: true },
  { key: "leave", label: "Leave", icon: "exit", tone: "destructive" },
];

/** Draws on Android with the glyphs the menu needs already drawn, as the app warms them. */
async function onAndroid(
  component: Component,
  props: r<Record<string, unknown>>,
) {
  useThemeKind("android");
  env.system.os = "android";
  await warmRoles(
    ["more", "sort", "down", "check", "mute", "star", "copy", "exit", "info"],
    env.theme.color.text.primary,
  );
  const tree = draw(component, props);
  env.system.os = "ios";
  return tree;
}

test("a menu on iOS is the system menu on the kit's flat trigger, not glass: groups are sections, a loss is destructive, a choice is the system's checked toggle", () => {
  useThemeKind("ios");
  const chosen: string[] = [];
  const tree = draw(Menu, {
    trigger: { kind: "icon", icon: "more", accessibilityLabel: "More" },
    items: ITEMS,
    onSelect: (key: string) => chosen.push(key),
  });
  const [menu] = nodes(tree, "SwiftMenu");
  // The trigger is the kit's flat fill (AD1-1), so the system's glass button style is not asked for.
  expect(modifierOf(menu!, "buttonStyle").style).toBe("plain");
  expect(menu?.props.label).toMatchObject({
    props: { spec: { icon: "more", label: undefined } },
  });
  expect(modifierOf(menu!, "accessibilityLabel").label).toBe("More");
  const [section] = nodes(menu, "Section");
  expect(nodes(section, "SwiftButton").map((b) => b.props.label)).toEqual([
    "Mute",
    "Star",
  ]);
  const leave = nodes(menu, "SwiftButton").find(
    (b) => b.props.label === "Leave",
  );
  expect(leave?.props).toMatchObject({
    role: "destructive",
    systemImage: "rectangle.portrait.and.arrow.right",
  });
  (leave?.props.onPress as () => void)();
  expect(chosen).toEqual(["leave"]);
  const sort = draw(Menu, {
    trigger: { kind: "button", label: "Sort", icon: "sort" },
    selection: "single",
    items: [
      { key: "new", label: "Newest first", selected: true },
      { key: "old", label: "Oldest first" },
    ],
    onSelect: noop,
  });
  const [capsule] = nodes(sort, "SwiftMenu");
  expect(capsule?.props.label).toMatchObject({
    props: { spec: { label: "Sort", icon: "sort" } },
  });
  expect(modifierOf(capsule!, "accessibilityLabel").label).toBe(
    "Sort, Newest first",
  );
  expect(nodes(sort, "Toggle").map((t) => t.props.isOn)).toEqual([true, false]);
  expect(
    draw(Menu, {
      ...{
        trigger: { kind: "icon", icon: "more", accessibilityLabel: "More" },
      },
      items: [],
      onSelect: noop,
    }),
  ).toBeNull();
});

test("a menu trigger with words may name itself to a screen reader when the words alone do not say what it holds", () => {
  useThemeKind("ios");
  const tree = draw(Menu, {
    trigger: {
      kind: "button",
      label: "From 2 memories",
      icon: "memory",
      accessibilityLabel: "From 2 memories. Lists its memories",
    },
    items: [{ key: "0", label: "Memory 1" }],
    onSelect: noop,
  });
  const [menu] = nodes(tree, "SwiftMenu");
  expect(menu?.props.label).toMatchObject({
    props: { spec: { label: "From 2 memories", icon: "memory" } },
  });
  expect(modifierOf(menu!, "accessibilityLabel").label).toBe(
    "From 2 memories. Lists its memories",
  );
});

test("a menu on Android is the Material module's menu with glyphs, groups, the destructive colour and a dimmed disabled item", async () => {
  const chosen: string[] = [];
  const tree = await onAndroid(Menu, {
    trigger: { kind: "icon", icon: "more", accessibilityLabel: "More" },
    items: ITEMS,
    onSelect: (key: string) => chosen.push(key),
  });
  expect(nodes(tree, "DropdownMenu")).toHaveLength(0);
  const [menu] = nodes(tree, "MenuButtonView");
  const items = menu?.props.items as Record<string, unknown>[];
  expect(
    items.map((item) => [
      item.key,
      item.group,
      item.destructive,
      item.disabled,
    ]),
  ).toEqual([
    ["mute", "chat", undefined, undefined],
    ["star", "chat", undefined, undefined],
    ["off", undefined, undefined, true],
    ["leave", undefined, true, undefined],
  ]);
  expect(items.every((item) => typeof item.icon === "string")).toBe(true);
  expect(menu?.props).toMatchObject({
    description: "More",
    containerColor: env.theme.color.surface.modal.base,
    destructiveColor: env.theme.color.status.destructive,
  });
  // The module draws a disabled item dimmed and reports no choice of it.
  const choose = menu?.props.onItemChosen as (event: unknown) => void;
  choose({ nativeEvent: { key: "star" } });
  expect(chosen).toEqual(["star"]);
  // A trigger is an icon button, with no words of its own.
  expect(menu?.props.label).toBeUndefined();
  // A trigger with words is the module's tonal button with those words and its glyph, in a host as wide as its words.
  const sort = await onAndroid(Menu, {
    trigger: { kind: "button", label: "Sort", icon: "sort" },
    selection: "single",
    items: [
      { key: "new", label: "Newest first", selected: true },
      { key: "old", label: "Oldest first" },
    ],
    onSelect: noop,
  });
  const [labelled] = nodes(sort, "MenuButtonView");
  expect(labelled?.props).toMatchObject({
    label: "Sort",
    description: "Sort, Newest first",
  });
  expect(String(labelled?.props.triggerIcon)).toContain("sort");
  expect(nodes(sort, "ComposeHost")[0]?.props.matchContents).toMatchObject({
    horizontal: true,
  });
  // In a menu that picks one, the choice without a glyph keeps a glyph's room, so the labels line up.
  const picks = labelled?.props.items as Record<string, unknown>[];
  expect(picks.map((item) => [item.checked, item.keepsRoom])).toEqual([
    [true, true],
    [false, true],
  ]);
});

test("on Android a menu where any item leads with a check or a glyph keeps that slot in every item, so the labels of each group stand on one edge (AD1-22)", async () => {
  // Newest first is picked (a check), Oldest first is not, and Share leads with a glyph; Restore purchase has neither.
  const mixed = await onAndroid(Menu, {
    trigger: { kind: "icon", icon: "more", accessibilityLabel: "More" },
    items: [
      { key: "new", label: "Newest first", selected: true, group: "sort" },
      { key: "old", label: "Oldest first", selected: false, group: "sort" },
      { key: "star", label: "Star", icon: "star", group: "more" },
      { key: "restore", label: "Restore purchase", group: "more" },
    ],
    onSelect: noop,
  });
  const items = nodes(mixed, "MenuButtonView")[0]?.props.items as Record<
    string,
    unknown
  >[];
  expect(items.map((item) => [item.key, item.keepsRoom])).toEqual([
    ["new", true],
    ["old", true],
    ["star", undefined],
    ["restore", true],
  ]);
  // A menu of plain actions keeps no slot: nothing to line up.
  const plain = await onAndroid(Menu, {
    trigger: { kind: "icon", icon: "more", accessibilityLabel: "More" },
    items: [
      { key: "a", label: "Copy link" },
      { key: "b", label: "Restore purchase" },
    ],
    onSelect: noop,
  });
  const labels = nodes(plain, "MenuButtonView")[0]?.props.items as Record<
    string,
    unknown
  >[];
  expect(labels.every((item) => item.keepsRoom === undefined)).toBe(true);
});

test("an icon button with a menu in place of an action is the kit's menu with that button as its trigger", async () => {
  useThemeKind("ios");
  const menu = { items: ITEMS, selection: "none", onSelect: noop };
  const ios = draw(IconButton, {
    icon: "sort",
    accessibilityLabel: "Sort",
    menu,
  });
  expect(
    modifierOf(nodes(ios, "SwiftMenu")[0]!, "accessibilityLabel").label,
  ).toBe("Sort");
  const android = await onAndroid(IconButton, {
    icon: "sort",
    accessibilityLabel: "Sort",
    menu,
  });
  expect(nodes(android, "MenuButtonView")[0]?.props.description).toBe("Sort");
  expect(nodes(android, "IconButtonView")).toHaveLength(0);
});

test("a message's long press is the system context menu over a shadowless preview on iOS, and the feature's selection mode on Android", () => {
  useThemeKind("ios");
  const chosen: string[] = [];
  const props = {
    id: "m1",
    items: [
      { key: "reply", label: "Reply", icon: "reply" },
      { key: "delete", label: "Delete", icon: "trash", tone: "destructive" },
    ],
    onSelect: (key: string) => chosen.push(key),
    children: "See you at 8",
    android: {
      onLongPress: () => chosen.push("selection"),
      accessibilityLabel: "See you at 8",
    },
  };
  const [preview] = nodes(draw(ContextMenu, props), "ContextPreviewView");
  expect(preview?.props.actions).toEqual([
    {
      key: "reply",
      title: "Reply",
      systemImage: "arrowshape.turn.up.left",
      destructive: false,
    },
    { key: "delete", title: "Delete", systemImage: "trash", destructive: true },
  ]);
  // A group of items is an inline section; a disabled item is dimmed and a picked one checked, by the module.
  const [grouped] = nodes(
    draw(ContextMenu, {
      ...props,
      items: [
        { key: "copy", label: "Copy", disabled: true },
        { key: "pin", label: "Pin", selected: true, group: "keep" },
      ],
    }),
    "ContextPreviewView",
  );
  expect(grouped?.props.actions).toEqual([
    { key: "copy", title: "Copy", destructive: false, disabled: true },
    {
      key: "pin",
      title: "Pin",
      destructive: false,
      picked: true,
      group: "keep",
    },
  ]);
  // Content that says nothing of its corners is lifted rounded as a bubble's outer corner; a bubble passes its own four.
  const { bubble, bubbleJoined } = env.theme.radius;
  expect(preview?.props.cornerRadii).toEqual({
    topLeft: bubble,
    topRight: bubble,
    bottomRight: bubble,
    bottomLeft: bubble,
  });
  const tail = {
    topLeft: bubble,
    topRight: bubble,
    bottomRight: bubble,
    bottomLeft: bubbleJoined,
  };
  const [tailed] = nodes(
    draw(ContextMenu, { ...props, corners: tail }),
    "ContextPreviewView",
  );
  expect(tailed?.props.cornerRadii).toEqual(tail);
  // Views that belong with the content but sit outside it (a message's reactions), and the one the menu stays above (the composer's dock), are named for the module; left out they are not passed.
  const [named] = nodes(
    draw(ContextMenu, {
      ...props,
      attached: "reactions:m1",
      clearOf: "composer-dock",
    }),
    "ContextPreviewView",
  );
  expect(named?.props).toMatchObject({
    attachedId: "reactions:m1",
    clearOfId: "composer-dock",
  });
  expect(preview?.props).not.toHaveProperty("attachedId");
  expect(preview?.props).not.toHaveProperty("clearOfId");
  expect(text(preview)).toBe("See you at 8");
  (preview?.props.onActionChosen as (event: unknown) => void)({
    nativeEvent: { key: "reply" },
  });
  useThemeKind("android");
  const tree = draw(ContextMenu, props);
  expect(nodes(tree, "ContextPreviewView")).toHaveLength(0);
  const [target] = nodes(tree, "Pressable");
  expect(target?.props.accessibilityLabel).toBe("See you at 8");
  (target?.props.onLongPress as () => void)();
  expect(chosen).toEqual(["reply", "selection"]);
  expect(text(draw(ContextMenu, { ...props, android: undefined }))).toBe(
    "See you at 8",
  );
});

test("with the preview module the palette is checked actions, the memories are a titled section with their second lines, and each choice reaches its own handler", () => {
  useThemeKind("ios");
  const chosen: string[] = [];
  const props = {
    id: "m1",
    items: [
      { key: "reply", label: "Reply", icon: "reply" },
      { key: "archive", label: "Archive", disabled: true },
    ],
    reactions: {
      label: "Reactions",
      options: [
        {
          emoji: "👍",
          label: "Thumbs up",
          accessibilityLabel: "Remove Thumbs up reaction",
          picked: true,
        },
        {
          emoji: "❤️",
          label: "Love",
          accessibilityLabel: "React with Love",
        },
      ],
      onReact: (emoji: string) => chosen.push(`react ${emoji}`),
      remove: {
        label: "Remove reaction",
        onPress: () => chosen.push("remove"),
      },
    },
    sections: [
      {
        key: "memories",
        title: "Memories",
        items: [
          { key: "memory:1", label: "Clinic check-up", detail: "Yours" },
          { key: "all", label: "View all", icon: "forward" },
        ],
      },
    ],
    onSelect: (key: string) => chosen.push(key),
    children: "See you at 8",
  };
  const [preview] = nodes(draw(ContextMenu, props), "ContextPreviewView");
  const actions = preview?.props.actions as {
    key: string;
    title: string;
    picked?: boolean;
    disabled?: boolean;
    detail?: string;
    group?: string;
    groupTitle?: string;
  }[];
  // The palette first, each an emoji spoken as its own label and the picked one marked, then Remove, the actions, and the section's items.
  expect(actions.map((action) => action.title)).toEqual([
    "Remove Thumbs up reaction",
    "React with Love",
    "Remove reaction",
    "Reply",
    "Archive",
    "Clinic check-up",
    "View all",
  ]);
  expect(actions.map((action) => action.picked)).toEqual([
    true,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
  ]);
  expect(actions.find((action) => action.key === "archive")?.disabled).toBe(
    true,
  );
  // The reactions are one untitled palette section of emoji, set apart from the actions (AD0-21).
  const reactions = actions.filter(
    (action) => (action as { emoji?: string }).emoji !== undefined,
  );
  expect(
    reactions.map((action) => (action as { emoji?: string }).emoji),
  ).toEqual(["👍", "❤️"]);
  expect(new Set(reactions.map((action) => action.group)).size).toBe(1);
  expect(reactions[0]?.groupTitle).toBeUndefined();
  // Remove is an item, not a palette entry, and takes the first action's group (none here) so no section of its own sets it apart.
  const remove = actions.find((action) => action.key === "react:remove");
  expect(remove).toMatchObject({ title: "Remove reaction" });
  expect(remove?.group).toBeUndefined();
  expect((remove as { emoji?: string }).emoji).toBeUndefined();
  const [grouped] = nodes(
    draw(ContextMenu, {
      ...props,
      items: [{ key: "reply", label: "Reply", group: "act" }],
    }),
    "ContextPreviewView",
  );
  expect(
    (grouped?.props.actions as { key: string; group?: string }[]).find(
      (action) => action.key === "react:remove",
    )?.group,
  ).toBe("act");
  // The memories are one titled section, the second line under the first.
  const memories = actions.filter((action) => action.groupTitle !== undefined);
  expect(memories.map((action) => action.key)).toEqual(["memory:1", "all"]);
  expect(new Set(memories.map((action) => action.group)).size).toBe(1);
  expect(memories.map((action) => action.groupTitle)).toEqual([
    "Memories",
    "Memories",
  ]);
  expect(memories[0]?.detail).toBe("Yours");
  // The module reports no disabled item, so each choice it reports reaches its own handler.
  const choose = preview?.props.onActionChosen as (event: unknown) => void;
  for (const action of actions)
    if (action.disabled !== true) choose({ nativeEvent: { key: action.key } });
  expect(chosen).toEqual([
    "react 👍",
    "react ❤️",
    "remove",
    "reply",
    "memory:1",
    "all",
  ]);
});

test("a message with nothing to offer is its content alone, on both platforms", () => {
  const props = {
    id: "m1",
    items: [],
    onSelect: noop,
    children: "See you at 8",
    android: { onLongPress: noop, accessibilityLabel: "See you at 8" },
  };
  useThemeKind("ios");
  const ios = draw(ContextMenu, props);
  expect(nodes(ios, "ContextPreviewView")).toHaveLength(0);
  expect(text(ios)).toBe("See you at 8");
  // Android's long press still starts selection mode: its bar may offer what the menu does not.
  useThemeKind("android");
  expect(nodes(draw(ContextMenu, props), "Pressable")).toHaveLength(1);
});

test("an info popover is a named (i) that opens the system popover on iOS and Material's rich tooltip on Android", () => {
  const props = {
    title: "Sync",
    body: "Your phone sends new messages.",
    accessibilityLabel: "About sync",
  };
  useThemeKind("ios");
  const shown = mount(InfoPopover, props);
  const [trigger] = nodes(nodes(shown.tree, "Popover.Trigger"), "SwiftButton");
  expect(modifierOf(trigger!, "accessibilityLabel").label).toBe("About sync");
  expect(nodes(shown.tree, "Popover")[0]?.props.isPresented).toBe(false);
  (trigger?.props.onPress as () => void)();
  shown.flush();
  expect(nodes(shown.tree, "Popover")[0]?.props.isPresented).toBe(true);
  expect(words(nodes(shown.tree, "Popover.Content"))).toContain(
    "Your phone sends new messages.",
  );
});

test("on Android the (i) is the Material module's tooltip box, which opens below the (i) when the page has no room above it (AD1-20)", async () => {
  const tree = await onAndroid(InfoPopover, {
    title: "Sync",
    body: "Your phone sends new messages.",
    accessibilityLabel: "About sync",
  });
  const [tip] = nodes(tree, "InfoPopoverView");
  expect(tip?.props).toMatchObject({
    title: "Sync",
    body: "Your phone sends new messages.",
    description: "About sync",
    containerColor: env.theme.color.surface.modal.base,
    titleColor: env.theme.color.text.primary,
    contentColor: env.theme.color.text.secondary,
    iconColor: env.theme.color.text.secondary,
  });
  // The room the header takes at the top of the window is the tooltip's to keep clear: none outside a navigator.
  expect(tip?.props.clearTop).toBe(0);
  expect(tip?.props.icon).not.toBe("");
});

// The presentation modifiers belong on the Group inside the sheet: on the sheet itself they reach the host, not the presentation (AD1-29).
const presented = (tree: unknown) => nodes(tree, "SwiftGroup")[0]!;
const background = (tree: unknown): unknown =>
  modifierOf(presented(tree), "presentationBackgroundInteraction").interaction;

test("a sheet has its heading on both platforms, on the modal surface, and dims what is behind at every height (no undimmed option, §0 R-9)", () => {
  const props = {
    open: true,
    title: "Sources",
    onDismiss: noop,
    children: "Rows",
  };
  useThemeKind("ios");
  const ios = draw(Sheet, props);
  expect(text(ios)).toContain("Sources");
  expect(background(ios)).toBe("disabled");
  expect(modifierOf(presented(ios), "presentationDetents").detents).toEqual([
    "medium",
    "large",
  ]);
  // The grabber and the sheet's own tone (so its groups can be lighter than it) are asked for, and the content fills the sheet from its top.
  expect(
    modifierOf(presented(ios), "presentationDragIndicator").visibility,
  ).toBe("visible");
  expect(modifierOf(presented(ios), "presentationBackground").style).toBe(
    env.theme.color.surface.modal.base,
  );
  const [fill] = nodes(ios, "VStack");
  expect(modifierOf(fill!, "frame")).toMatchObject({
    maxWidth: Infinity,
    maxHeight: Infinity,
    alignment: "top",
  });
  const fit = draw(Sheet, { ...props, detents: ["fit"] });
  expect(background(fit)).toBe("disabled");
  // A fit sheet takes its content's height from the system, and its content does not fill the height.
  expect(nodes(fit, "BottomSheet")[0]?.props.fitToContents).toBe(true);
  expect(() => modifierOf(presented(fit), "presentationDetents")).toThrow();
  expect(
    modifierOf(nodes(fit, "VStack")[0]!, "frame").maxHeight,
  ).toBeUndefined();
  useThemeKind("android-dark");
  const android = draw(Sheet, { ...props, detents: ["large"] });
  expect(nodes(android, "ModalBottomSheet")[0]?.props).toMatchObject({
    containerColor: env.theme.color.surface.modal.base,
    scrimColor: env.theme.color.scrim.modal,
    skipPartiallyExpanded: true,
    showDragHandle: true,
  });
  expect(text(android)).toContain("Sources");
  expect(draw(Sheet, { ...props, open: false })).toBeNull();
});

test("on Android a sheet's content may take the window less the status bar, the drag handle and the keyboard, so it stops under the status bar with its handle and title in view, and says what is left to its content (AD1-18)", () => {
  useThemeKind("android");
  const tree = draw(Sheet, {
    open: true,
    title: "Country",
    onDismiss: noop,
    children: "Rows",
  });
  const [host] = nodes(tree, "ComposeRNHostView");
  const [box] = nodes(host, "View");
  expect(styleOf(box!).maxHeight).toBe(
    env.window.height - env.insets.top - DRAG_HANDLE.area,
  );
});

test("a choice asked through the dialogs service is drawn by the root host, its choices side by side on Android while they fit", async () => {
  useThemeKind("android");
  const host = mount(DialogHost, {});
  host.flush();
  const answer = dialogs.choose({
    title: "Delete the message?",
    choices: [
      { key: "me", label: "Delete for me" },
      { key: "all", label: "Delete for everyone", tone: "destructive" },
    ],
  });
  host.update({});
  expect(dialogsOf(host.tree)).toHaveLength(1);
  const row = nodes(
    nodes(host.tree, "AlertDialog.ConfirmButton"),
    "FlowRow",
  )[0];
  const [, everyone] = nodes(row, "TextButton");
  expect(everyone?.props.colors).toMatchObject({
    contentColor: env.theme.color.status.destructive,
  });
  (everyone?.props.onClick as () => void)();
  expect(await answer).toBe("all");
  host.unmount();
});

test("a screen with a bottom bar lifts snackbars above it, and the system's bar at least, until it goes", () => {
  useThemeKind("ios");
  const host = mount(SnackbarHost, {});
  host.flush();
  snackbar.notify("Saved");
  host.flush();
  const rest = () => styleOf(nodes(host.tree, "Animated.View")[0]!).bottom;
  // Nothing lifts it: it rests on the system's bottom inset.
  expect(rest()).toBe(env.insets.bottom);
  const lower = snackbar.liftAbove(env.insets.bottom - 10);
  host.flush();
  expect(rest()).toBe(env.insets.bottom);
  lower();
  const lift = snackbar.liftAbove(180);
  host.flush();
  expect(rest()).toBe(180);
  lift();
  host.flush();
  expect(rest()).toBe(env.insets.bottom);
  host.unmount();
  snackbarSlot.clear();
});

test("snackbars rest above the keyboard, and above a bottom bar that rides on it, so none is hidden behind either (Remember this)", () => {
  for (const kind of ["ios", "android"] as const) {
    useThemeKind(kind);
    const host = mount(SnackbarHost, {});
    host.flush();
    snackbar.notify("Saved to Family memories");
    host.flush();
    const rest = () =>
      styleOf(
        kind === "ios"
          ? nodes(host.tree, "Animated.View")[0]!
          : nodes(host.tree, "View")[0]!,
      ).bottom;
    expect(rest()).toBe(env.insets.bottom);
    try {
      // Nothing on the screen: it stands on the keyboard.
      keyboard.isVisible = true;
      keyboard.height = 336;
      host.update({});
      expect(rest()).toBe(336);
      // The composer rides on the keyboard, reaching 120 up from the edge with the keyboard down: only what it
      // reaches over the inset is added to the keyboard's height.
      const lift = snackbar.liftAbove(120);
      host.flush();
      expect(rest()).toBe(336 + 120 - env.insets.bottom);
      // The keyboard goes: back to the bar over the inset.
      keyboard.isVisible = false;
      host.update({});
      expect(rest()).toBe(120);
      lift();
    } finally {
      keyboard.isVisible = false;
      keyboard.height = 0;
    }
    host.unmount();
    snackbarSlot.clear();
  }
  useThemeKind("ios");
});

test("the snackbar host draws Material's snackbar on Android and a capsule with its action on iOS, which goes by itself", () => {
  useThemeKind("android");
  const android = draw(SnackbarHost, {});
  // The inverse surface, neutral and apart from the primary fill of the buttons beside it; the action in its quieter step (OWN-1, T17).
  const [material] = nodes(android, "ComposeSnackbar");
  expect(material?.props).toMatchObject({
    containerColor: env.theme.color.inverse.surface,
    contentColor: env.theme.color.inverse.onSurface,
    actionContentColor: env.theme.color.inverse.action,
  });
  expect(env.theme.color.inverse.surface).not.toBe(env.theme.color.accent.fill);
  // It stands on the page's 16 dp margins with no shadow: the host is wider and taller than the notice by Material's own room and cropped to it.
  const [crop] = nodes(android, "View");
  expect(styleOf(crop!)).toMatchObject({
    left: env.theme.spacing[4],
    right: env.theme.spacing[4],
    overflow: "hidden",
  });
  expect(styleOf(nodes(android, "ComposeHost")[0]!)).toMatchObject({
    left: -NOTICE.android.ring,
    right: -NOTICE.android.ring,
    top: -NOTICE.android.ring,
  });
  useThemeKind("ios");
  const host = mount(SnackbarHost, {});
  host.flush();
  expect(host.tree).toBeNull();
  const undone: string[] = [];
  snackbar.notify("Memory deleted", {
    action: { label: "Undo", onPress: () => undone.push("undo") },
  });
  host.flush();
  expect(text(host.tree)).toContain("Memory deleted");
  // iOS (OWN-1): the notice is the system's regular glass in a capsule, the action a button at its end in the label colour.
  const [glass] = nodes(host.tree, "HStack").flatMap((node: r<Node>) =>
    modifiersOf(node).filter((modifier) => modifier.$type === "glassEffect"),
  );
  expect(glass).toMatchObject({
    shape: "capsule",
    glass: { variant: "regular" },
  });
  const action = nodes(host.tree, "Pressable").find(
    (node: r<Node>) => text(node) === "Undo",
  );
  (action?.props.onPress as () => void)();
  host.flush();
  expect(undone).toEqual(["undo"]);
  expect(render(host.tree)).toBeNull();
  host.unmount();
});
