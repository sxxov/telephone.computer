import { expect, test } from "bun:test";
import "./ui.support";
import { formRows, pressRow, rowOf, said } from "./space-native.support";
import { feature } from "./chats.support";
import {
  createElement,
  decorations,
  draw,
  everyNode,
  loadSource,
  modifierOf,
  mount,
  nodes,
  pressable,
  styleOf,
  symbols,
  text,
  useThemeKind,
  type Node,
  type ThemeKind,
} from "./ui.support";
import { ICONS } from "../../../packages/client/messenger/src/ui/icons";
import { confirmDialogProps } from "../../../packages/client/messenger/src/ui/form/confirm";
import {
  clearMemoriesQuestion,
  exitQuestion,
  removeFromSpaceQuestion,
  reportQuestion,
} from "../../../packages/client/messenger/src/features/chat-settings/confirmations";

// The chat settings as a native form (ui.md 3.5, C132): what each row says and
// does, the confirmation behind every action that cannot be undone, and which
// source rows exist. The views are render-only; the sections' hooks feed them.

const dir = "chat-settings/components";
const ProfileHeader = await feature(
  `${dir}/ProfileHeader.tsx`,
  "ProfileHeader",
);
const HeaderActions = await feature(
  `${dir}/HeaderActions.tsx`,
  "HeaderActions",
);
const HeaderBlock = await feature(`${dir}/HeaderBlock.tsx`, "HeaderBlock");
const MemoriesView = await feature(`${dir}/MemoriesView.tsx`, "MemoriesView");
const SpaceView = await feature(`${dir}/SpaceView.tsx`, "SpaceView");
const AboutView = await feature(`${dir}/SourceViews.tsx`, "AboutView");
const SettingsView = await feature(`${dir}/SourceViews.tsx`, "SettingsView");
const LeaveView = await feature(`${dir}/SourceViews.tsx`, "LeaveView");
const CaptionView = await feature(`${dir}/SourceViews.tsx`, "CaptionView");

const useAnnounce = (await loadSource(
  "features/chat-settings/announce.ts",
  "useAnnounce",
)) as unknown as (
  message: string | null | undefined,
  announce: (message: string) => void,
) => void;

const noop = () => undefined;
const KINDS: ThemeKind[] = ["ios", "android"];
const call = (node: r<Node>, prop = "onPress") =>
  (node.props[prop] as () => void)();
const photo = { uri: null, attempt: 0, onLoad: noop, onError: noop };

function header(extra: r<Record<string, unknown>> = {}) {
  return draw(ProfileHeader, {
    title: "Tan family",
    network: "whatsapp",
    seed: "chat-1",
    image: photo,
    memberCount: null,
    ...extra,
  });
}

test("the header is a 96 pt avatar, the chat's name as a heading, and the source app's badge with the member count", () => {
  useThemeKind("ios");
  const tree = header({ memberCount: 6 });
  const avatar = nodes(tree, "View").find(
    (node: r<Node>) => styleOf(node).width === 96,
  );
  expect(avatar).toBeDefined();
  expect(text(tree)).toContain("TF");
  const [name] = nodes(tree, "Text").filter(
    (node: r<Node>) => node.props.accessibilityRole === "header",
  );
  expect(text(name!)).toBe("Tan family");
  expect(styleOf(name!)).toMatchObject({ textAlign: "center" });
  const badge = nodes(tree, "View").find(
    (node: r<Node>) => node.props.accessibilityLabel === "WhatsApp",
  );
  expect(badge?.props.accessibilityRole).toBe("image");
  expect(text(tree)).toContain("6 members");
  expect(decorations(tree)).toEqual([]);
});

test("until the read model gives the group's size the line names the source app", () => {
  useThemeKind("ios");
  expect(text(header())).toContain("WhatsApp");
  expect(text(header())).not.toContain("members");
  expect(text(header({ network: "instagram" }))).toContain("Instagram");
  useThemeKind("android");
  expect(text(header({ memberCount: 1 }))).toContain("1 member");
});

test("the avatar block is the form's first row with no card behind it on iOS, and a hosted list item on Android, and the actions beside it are the form's own rows", () => {
  useThemeKind("ios");
  const block = draw(HeaderBlock, {
    children: createElement("View", { testID: "profile" }),
    actions: createElement("View", { testID: "actions" }),
  });
  const [section] = nodes(block, "Section");
  expect(section).toBeDefined();
  const [row] = nodes(section, "VStack");
  expect(modifierOf(row!, "listRowBackground").color).toBe("clear");
  expect(modifierOf(row!, "listRowSeparator").visibility).toBe("hidden");
  expect(modifierOf(row!, "listRowInsets")).toMatchObject({
    top: 0,
    leading: 0,
    bottom: 0,
    trailing: 0,
  });
  // The avatar is hosted by the form, which gives it the row's width and the height it needs.
  const [host] = nodes(block, "SwiftRNHostView");
  expect(host?.props.matchContents).toEqual({ vertical: true });
  // The views the test gave an id; the width root Android hosts a view in (FormCustom) has none.
  const testIds = (tree: unknown) =>
    nodes(tree, "View")
      .map((node) => node.props.testID)
      .filter((id) => id !== undefined);
  expect(testIds(host)).toEqual(["profile"]);
  // The actions are a row of the same section, outside the hosted view.
  expect(testIds(section)).toEqual(["profile", "actions"]);
  useThemeKind("android");
  const android = draw(HeaderBlock, {
    children: createElement("View", { testID: "profile" }),
    actions: createElement("View", { testID: "actions" }),
  });
  expect(nodes(android, "Section")).toHaveLength(0);
  const [hosted] = nodes(android, "ComposeRNHostView");
  expect(testIds(hosted)).toEqual(["profile"]);
  expect(testIds(android)).toEqual(["profile", "actions"]);
});

function actions(extra: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const tree = draw(HeaderActions, {
    onSearch: () => calls.push("search"),
    openApp: {
      appName: "WhatsApp",
      busy: false,
      onOpen: () => calls.push("open"),
    },
    status: null,
    ...extra,
  });
  return { calls, tree };
}

test("on iOS the actions are two plain SwiftUI buttons in a form row with no card, each a glass circle with its name under it, and nothing is hosted inside the form", () => {
  useThemeKind("ios");
  const { calls, tree } = actions();
  expect(text(tree)).toBe("SearchOpen in app");
  call(pressable(tree, "Search"));
  call(pressable(tree, "Open WhatsApp"));
  expect(calls).toEqual(["search", "open"]);
  // The glyphs are the table's SF Symbols, in glass circles that answer a touch.
  const glyphs = nodes(tree, "SwiftImage");
  expect(glyphs.map((glyph) => glyph.props.systemName)).toEqual([
    ICONS.search.ios,
    ICONS.openInApp.ios,
  ]);
  expect(modifierOf(glyphs[0]!, "glassEffect")).toMatchObject({
    glass: { interactive: true },
    shape: "circle",
  });
  // The two glass circles are neighbours, so they share one glass container.
  const [container] = nodes(tree, "GlassEffectContainer");
  expect(nodes(container, "SwiftButton")).toHaveLength(2);
  // Each button is plain, so it takes its own tap and not the whole list row's.
  const buttons = nodes(tree, "SwiftButton");
  expect(buttons).toHaveLength(2);
  for (const button of buttons)
    expect(modifierOf(button, "buttonStyle").style).toBe("plain");
  // A row without a card or a separator, in the form itself: no host of its own.
  const [row] = nodes(tree, "VStack");
  expect(modifierOf(row!, "listRowBackground").color).toBe("clear");
  expect(modifierOf(row!, "listRowSeparator").visibility).toBe("hidden");
  expect(nodes(tree, "SwiftHost")).toHaveLength(0);
  expect(nodes(tree, "SwiftRNHostView")).toHaveLength(0);
  expect(symbols(tree, "mute")).toHaveLength(0);
  expect(symbols(tree, "bell")).toHaveLength(0);
});

test("on Android the actions are a Compose row of two tonal icon buttons, each with its name under it, and no Mute while the phone keeps no mute state", () => {
  useThemeKind("android");
  const { calls, tree } = actions();
  expect(nodes(tree, "Row")).toHaveLength(1);
  const buttons = nodes(tree, "FilledTonalIconButton");
  expect(buttons).toHaveLength(2);
  expect(text(tree)).toBe("SearchOpen in app");
  call(pressable(tree, "Search"));
  call(pressable(tree, "Open WhatsApp"));
  expect(calls).toEqual(["search", "open"]);
  expect(nodes(tree, "ComposeHost")).toHaveLength(0);
  expect(nodes(tree, "ComposeRNHostView")).toHaveLength(0);
  expect(nodes(tree, "GlassView")).toHaveLength(0);
});

test("while the source app opens its button is disabled, and what went wrong shows under the actions without a live region the platform ignores", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const busy = actions({
      openApp: { appName: "WhatsApp", busy: true, onOpen: noop },
      status: "Opening WhatsApp…",
    });
    expect(pressable(busy.tree, "Open WhatsApp").props.disabled).toBe(true);
    expect(pressable(busy.tree, "Search").props.disabled).toBe(false);
    expect(text(busy.tree)).toContain("Opening WhatsApp…");
    const failed = actions({
      status: "Couldn't open WhatsApp. Is it installed on this phone?",
    });
    expect(text(failed.tree)).toContain("Is it installed");
    expect(text(actions().tree)).not.toContain("installed");
    // The announcement is the screen's (`useAnnounce`): iOS reads no live region.
    expect(
      everyNode(failed.tree).some(
        (node: r<Node>) => node.props.accessibilityLiveRegion !== undefined,
      ),
    ).toBe(false);
  }
});

function memories(extra: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const tree = draw(MemoriesView, {
    count: { kind: "ready", count: 12, more: false },
    clear: "idle",
    cleared: null,
    onOpen: () => calls.push("open"),
    onAskClear: () => calls.push("ask"),
    ...extra,
  });
  return { calls, tree };
}

test("Memories shows how many there are and opens them in Search, and Clear all memories asks first", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { calls, tree } = memories();
    pressRow(tree, "Memories, 12");
    pressRow(tree, "Clear all memories");
    expect(calls).toEqual(["open", "ask"]);
    expect(symbols(tree, "memory")).toHaveLength(1);
    expect(symbols(tree, "trash")).toHaveLength(1);
    // Nothing is asked by the view itself: the screen asks, in one native dialog.
    expect(nodes(tree, "ConfirmationDialog")).toHaveLength(0);
    expect(nodes(tree, "AlertDialog")).toHaveLength(0);
  }
});

test("the clear confirmation names the memories and the chat, Clear is the destructive choice, and Cancel runs nothing", () => {
  const ran: string[] = [];
  const asked = clearMemoriesQuestion(
    { kind: "ready", count: 12, more: false },
    "Tan family",
    () => ran.push("clear"),
  );
  const closed: string[] = [];
  const dialog = confirmDialogProps(asked, "", {
    onText: noop,
    close: () => closed.push("close"),
  });
  expect(dialog).toMatchObject({
    visible: true,
    title: "Clear all memories?",
    message:
      "The 12 memories from Tan family will no longer be used for suggestions.",
  });
  expect(dialog.actions).toHaveLength(1);
  expect(dialog.actions[0]).toMatchObject({
    label: "Clear",
    tone: "destructive",
  });
  dialog.onCancel();
  expect(closed).toEqual(["close"]);
  expect(ran).toEqual([]);
  dialog.actions[0]!.onPress();
  expect(closed).toEqual(["close", "close"]);
  expect(ran).toEqual(["clear"]);
  // A count that is not exact is not named.
  expect(
    clearMemoriesQuestion({ kind: "ready", count: 50, more: true }, "Tan", noop)
      .message,
  ).toBe("The memories from Tan will no longer be used for suggestions.");
});

test("with nothing to clear there is no Clear row, and a count that is not read shows no value", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const none = memories({ count: { kind: "ready", count: 0, more: false } });
    expect(formRows(none.tree).map((row) => row.label)).toEqual([
      "Memories, 0",
    ]);
    pressRow(none.tree, "Memories, 0");
    expect(none.calls).toEqual(["open"]);
    const loading = memories({ count: { kind: "loading" } });
    expect(formRows(loading.tree).map((row) => row.label)).toEqual([
      "Memories",
    ]);
    const long = memories({ count: { kind: "ready", count: 50, more: true } });
    expect(formRows(long.tree).map((row) => row.label)).toEqual([
      "Memories, 50+",
      "Clear all memories",
    ]);
  }
});

test("while memories clear a native progress view waits in place of a caption and the Clear row is disabled", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const clearing = memories({ clear: "clearing" });
    expect(rowOf(clearing.tree, "Clear all memories").disabled).toBe(true);
    expect(said(clearing.tree)).toContain("Clearing memories…");
    const bars = nodes(
      clearing.tree,
      kind === "ios" ? "ProgressView" : "LinearProgress",
    );
    expect(bars).toHaveLength(1);
    // The server does not say how many there are in all, so the bar waits.
    expect(bars[0]?.props.value ?? bars[0]?.props.progress).toBeUndefined();
    // The count the server has cleared so far is the line under the bar, once it says.
    expect(said(clearing.tree)).not.toContain("cleared");
    const counted = memories({ clear: "clearing", cleared: 1200 });
    expect(said(counted.tree)).toContain("1,200 cleared");
    expect(said(counted.tree).match(/Clearing memories…/g)).toHaveLength(1);
  }
});

test("when a clear ends the caption says how it went, and an idle one says nothing", () => {
  useThemeKind("ios");
  expect(said(memories({ clear: "cleared" }).tree)).toContain(
    "Memories cleared.",
  );
  expect(said(memories({ clear: "failed" }).tree)).toContain(
    "Couldn't clear memories. Try again.",
  );
  expect(said(memories({ clear: "busy" }).tree)).toContain("Try again shortly");
  expect(said(memories().tree)).not.toContain("Clearing");
  expect(nodes(memories().tree, "ProgressView")).toHaveLength(0);
});

function space(extra: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const tree = draw(SpaceView, {
    name: "Family",
    status: "",
    removing: false,
    onOpen: () => calls.push("open"),
    onAskRemove: () => calls.push("ask"),
    ...extra,
  });
  return { calls, tree };
}

test("the Space row names the Space and opens it, and Remove from Space says what it does and asks first", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { calls, tree } = space();
    pressRow(tree, "Space, Family");
    pressRow(tree, "Remove from Space");
    expect(calls).toEqual(["open", "ask"]);
    expect(said(tree)).toContain(
      "Memories from this chat stop being shared with Family members.",
    );
  }
});

test("the removal confirmation repeats what changes, and Remove is the destructive choice", () => {
  const ran: string[] = [];
  const asked = removeFromSpaceQuestion("Family", () => ran.push("remove"));
  const dialog = confirmDialogProps(asked, "", { onText: noop, close: noop });
  expect(dialog).toMatchObject({
    visible: true,
    title: "Remove from Space?",
    message: "Memories from this chat stop being shared with Family members.",
  });
  expect(dialog.actions[0]).toMatchObject({
    label: "Remove",
    tone: "destructive",
  });
  dialog.actions[0]!.onPress();
  expect(ran).toEqual(["remove"]);
});

test("a removal in progress disables the row and shows its spinner, and one the server refused replaces the caption with why", () => {
  useThemeKind("ios");
  const removing = space({ removing: true });
  expect(rowOf(removing.tree, "Remove from Space").disabled).toBe(true);
  expect(nodes(removing.tree, "ProgressView")).toHaveLength(1);
  const refused = space({
    status: "You can no longer change this Space.",
  }).tree;
  expect(said(refused)).toContain("You can no longer change this Space.");
  expect(said(refused)).not.toContain("stop being shared");
});

function leave(
  features: r<Record<string, unknown>>,
  extra: r<Record<string, unknown>> = {},
) {
  const calls: string[] = [];
  const tree = draw(LeaveView, {
    features,
    network: "whatsapp",
    exit: "idle",
    report: "idle",
    status: "",
    onAsk: (action: string) => calls.push(`ask ${action}`),
    ...extra,
  });
  return { calls, tree };
}

test("each setting the source reports gets its row, in the source's words, and none else does", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const invited: string[] = [];
    const all = draw(SettingsView, {
      features: {
        disappearing: "Off",
        encryption: "Messages are end-to-end encrypted",
        permissions: "Only admins can change this. Mum is an admin.",
        invite: () => invited.push("link"),
      },
    });
    expect(formRows(all).map((row) => row.label)).toEqual([
      "Disappearing messages, Off",
      "Encryption, Messages are end-to-end encrypted",
      "Group permissions, Only admins can change this. Mum is an admin.",
      "Invite via link",
    ]);
    pressRow(all, "Invite via link");
    expect(invited).toEqual(["link"]);
    // Reported information is not an action: only the invite link takes a press.
    expect(formRows(all).filter((row) => row.press !== undefined)).toHaveLength(
      1,
    );
    expect(symbols(all, "lock")).toHaveLength(1);
    const partial = draw(SettingsView, {
      features: { disappearing: "24 hours" },
    });
    expect(formRows(partial).map((row) => row.label)).toEqual([
      "Disappearing messages, 24 hours",
    ]);
    const about = draw(AboutView, { description: "Sunday lunch plans" });
    expect(formRows(about).map((row) => row.label)).toEqual([
      "Group description, Sunday lunch plans",
    ]);
    expect(formRows(about)[0]?.press).toBeUndefined();
  }
});

test("Exit group and Report group exist only where the source supports them, and each asks first", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const exitOnly = leave({ exit: async () => undefined });
    expect(formRows(exitOnly.tree).map((row) => row.label)).toEqual([
      "Exit group",
    ]);
    const both = leave({
      exit: async () => undefined,
      report: async () => undefined,
    });
    pressRow(both.tree, "Exit group");
    pressRow(both.tree, "Report group");
    expect(both.calls).toEqual(["ask exit", "ask report"]);
    expect(symbols(both.tree, "exit")).toHaveLength(1);
    expect(symbols(both.tree, "report")).toHaveLength(1);
  }
});

test("the Exit and Report confirmations name the chat and the source app, and Exit and Report are the destructive choices", () => {
  const ran: string[] = [];
  const exit = confirmDialogProps(
    exitQuestion("Tan family", "whatsapp", () => ran.push("exit")),
    "",
    { onText: noop, close: noop },
  );
  expect(exit).toMatchObject({
    title: "Exit Tan family?",
    message:
      "You will leave this group on WhatsApp and stop receiving its messages.",
  });
  expect(exit.actions[0]).toMatchObject({ label: "Exit", tone: "destructive" });
  const report = confirmDialogProps(
    reportQuestion("instagram", () => ran.push("report")),
    "",
    { onText: noop, close: noop },
  );
  expect(report).toMatchObject({
    title: "Report this group?",
    message: "The report goes to Instagram. Nobody in the group is told.",
  });
  expect(report.actions[0]).toMatchObject({
    label: "Report",
    tone: "destructive",
  });
  exit.actions[0]!.onPress();
  report.actions[0]!.onPress();
  expect(ran).toEqual(["exit", "report"]);
});

test("after Exit or Report the row says what happened, a try in flight disables its row, and a failure says to try again", () => {
  useThemeKind("ios");
  const features = {
    exit: async () => undefined,
    report: async () => undefined,
  };
  const done = leave(features, { exit: "done", report: "done" });
  expect(formRows(done.tree).map((row) => row.label)).toEqual([
    "You left this group",
    "Report sent to WhatsApp",
  ]);
  expect(symbols(done.tree, "check")).toHaveLength(2);
  const pending = leave(features, { exit: "pending" });
  expect(rowOf(pending.tree, "Exit group").disabled).toBe(true);
  expect(rowOf(pending.tree, "Report group").disabled).toBe(false);
  expect(nodes(pending.tree, "ProgressView")).toHaveLength(1);
  expect(
    said(
      leave(features, { status: "Couldn't leave the group. Try again." }).tree,
    ),
  ).toContain("Couldn't leave the group. Try again.");
});

test("the screen ends with a section that is only a caption naming the source app", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    expect(said(draw(CaptionView, { network: "whatsapp" }))).toContain(
      "Options follow what WhatsApp supports for this chat.",
    );
    expect(
      said(draw(CaptionView, { network: "facebook_messenger" })),
    ).toContain("Options follow what Messenger supports for this chat.");
    expect(formRows(draw(CaptionView, { network: "whatsapp" }))).toEqual([]);
  }
});

test("nothing draws a shadow or a border, and every press is a native button or list item", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    for (const tree of [
      header(),
      actions().tree,
      memories().tree,
      space().tree,
      draw(SettingsView, { features: { disappearing: "Off" } }),
      leave({ exit: async () => undefined }).tree,
    ]) {
      expect(decorations(tree)).toEqual([]);
      expect(nodes(tree, "Pressable").every((node) => node.props.native)).toBe(
        true,
      );
    }
  }
});

test("a failure is announced to a screen reader once, when it appears, and a message that clears or does not change is not", () => {
  const told: string[] = [];
  const announce = (message: string) => told.push(message);
  function Announcer(props: r<Record<string, unknown>>) {
    useAnnounce(props.message as string | null, announce);
    return null;
  }
  const screen = mount(Announcer, { message: null });
  screen.flush();
  expect(told).toEqual([]);
  screen.update({ message: "Couldn't open WhatsApp." });
  screen.flush();
  expect(told).toEqual(["Couldn't open WhatsApp."]);
  // The same words on a later render are not said again.
  screen.update({ message: "Couldn't open WhatsApp." });
  screen.flush();
  expect(told).toHaveLength(1);
  screen.update({ message: null });
  screen.flush();
  expect(told).toHaveLength(1);
  screen.update({ message: "" });
  screen.flush();
  expect(told).toHaveLength(1);
  screen.update({ message: "Couldn't clear memories. Try again." });
  screen.flush();
  expect(told).toEqual([
    "Couldn't open WhatsApp.",
    "Couldn't clear memories. Try again.",
  ]);
});
