import { expect, test } from "bun:test";
import { ICONS } from "../../../packages/client/messenger/src/ui/icons";
import {
  createElement,
  decorations,
  dialogOf,
  draw,
  loadSource,
  nodes,
  symbols,
  pressable,
  styleOf,
  text,
  env,
  useThemeKind,
  type Node,
} from "./ui.support";

// The chat settings' groups (ui.md 3.5): what each row says and does, the confirmation behind
// every action that cannot be undone, and which source rows exist. The views are render-only;
// the screen's hooks feed them.

const dir = "features/chat-settings/components";
const ProfileHeader = await loadSource(
  `${dir}/ProfileHeader.tsx`,
  "ProfileHeader",
);
const ActionsRow = await loadSource(`${dir}/ActionsRow.tsx`, "ActionsRow");
const MemoriesGroup = await loadSource(
  `${dir}/MemoriesGroup.tsx`,
  "MemoriesGroup",
);
const SpaceGroup = await loadSource(`${dir}/SpaceGroup.tsx`, "SpaceGroup");
const SourceGroups = await loadSource(
  `${dir}/SourceGroups.tsx`,
  "SourceGroups",
);
const SourceCaption = await loadSource(
  `${dir}/SourceCaption.tsx`,
  "SourceCaption",
);

const noop = () => undefined;
const call = (node: r<Node>, prop = "onPress") =>
  (node.props[prop] as () => void)();
const modal = (tree: unknown, title: string): Node => dialogOf(tree, title);
/** The text of the screen without the confirmations, which are always mounted and closed. */
function listText(value: unknown): string {
  if (Array.isArray(value)) return value.map(listText).join("");
  if (typeof value === "string" || typeof value === "number")
    return String(value);
  if (typeof value !== "object" || value === null || !("props" in value))
    return "";
  const node = value as Node;
  return node.type === "SwiftAlert" || node.type === "ConfirmationDialog"
    ? ""
    : listText(node.props.children);
}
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
  useThemeKind("ios-glass");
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
  useThemeKind("ios-glass");
  expect(text(header())).toContain("WhatsApp");
  expect(text(header())).not.toContain("members");
  expect(text(header({ network: "instagram" }))).toContain("Instagram");
  // The same on Android: the header is not a glass control.
  useThemeKind("android");
  expect(text(header({ memberCount: 1 }))).toContain("1 member");
});

function actions(extra: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const tree = draw(ActionsRow, {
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

test("the actions are Search and Open in app, each a button with its name, and there is no Mute while the phone keeps no mute state", () => {
  useThemeKind("ios-glass");
  const { calls, tree } = actions();
  expect(text(tree)).toBe("SearchOpen in app");
  call(pressable(tree, "Search"));
  call(pressable(tree, "Open WhatsApp"));
  expect(calls).toEqual(["search", "open"]);
  // Each action is a native button whose glyph is the table's SF Symbol.
  expect(nodes(tree, "SwiftImage")[0]?.props.systemName).toBe(ICONS.search.ios);
  expect(nodes(tree, "SwiftImage")[1]?.props.systemName).toBe(
    ICONS.openInApp.ios,
  );
  expect(symbols(tree, "mute")).toHaveLength(0);
  expect(symbols(tree, "bell")).toHaveLength(0);
});

test("while the source app opens its button is disabled, and what went wrong shows under the actions", () => {
  useThemeKind("ios-glass");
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
  const live = nodes(failed.tree, "View").find(
    (node: r<Node>) => node.props.accessibilityLiveRegion === "polite",
  );
  expect(text(live!)).toContain("Is it installed");
  expect(
    nodes(actions().tree, "View").some(
      (node: r<Node>) => node.props.accessibilityLiveRegion === "polite",
    ),
  ).toBe(false);
});

function memories(extra: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const tree = draw(MemoriesGroup, {
    title: "Tan family",
    count: { kind: "ready", count: 12, more: false },
    clear: "idle",
    asking: false,
    onOpen: () => calls.push("open"),
    onAskClear: () => calls.push("ask"),
    onConfirmClear: () => calls.push("clear"),
    onCancel: () => calls.push("cancel"),
    ...extra,
  });
  return { calls, tree };
}

test("Memories shows how many there are and opens them in Search, and Clear all memories asks first", () => {
  useThemeKind("ios-glass");
  const { calls, tree } = memories();
  call(pressable(tree, "Memories, 12"));
  call(pressable(tree, "Clear all memories"));
  expect(calls).toEqual(["open", "ask"]);
  expect(symbols(tree, "memory")).toHaveLength(1);
  expect(symbols(tree, "trash")).toHaveLength(1);
  // Nothing is asked until the row is pressed.
  expect(modal(tree, "Clear all memories?").props.visible).toBe(false);
});

test("the clear confirmation names the memories and the chat, and Clear or Cancel decide", () => {
  useThemeKind("ios-glass");
  const { calls, tree } = memories({ asking: true });
  const dialog = modal(tree, "Clear all memories?");
  expect(dialog.props.visible).toBe(true);
  expect(text(dialog)).toContain(
    "The 12 memories from Tan family will no longer be used for suggestions.",
  );
  call(pressable(dialog, "Clear"));
  call(pressable(dialog, "Cancel"));
  expect(calls).toEqual(["clear", "cancel"]);
  // Clear is the destructive choice.
  expect((pressable(dialog, "Clear").props.native as Node).props.role).toBe(
    "destructive",
  );
});

test("with nothing to clear there is no Clear row, and a count that is not read shows no value", () => {
  useThemeKind("ios-glass");
  const none = memories({ count: { kind: "ready", count: 0, more: false } });
  expect(listText(none.tree)).not.toContain("Clear all memories");
  call(pressable(none.tree, "Memories, 0"));
  expect(none.calls).toEqual(["open"]);
  const loading = memories({ count: { kind: "loading" } });
  expect(pressable(loading.tree, "Memories").props.accessibilityLabel).toBe(
    "Memories",
  );
  expect(listText(loading.tree)).not.toContain("Clear all memories");
  const long = memories({ count: { kind: "ready", count: 50, more: true } });
  expect(pressable(long.tree, "Memories, 50+").props.accessibilityRole).toBe(
    "button",
  );
  expect(listText(long.tree)).toContain("Clear all memories");
});

test("while memories clear the row is disabled and the caption says how it went", () => {
  useThemeKind("ios-glass");
  const clearing = memories({ clear: "clearing" });
  expect(pressable(clearing.tree, "Clear all memories").props.disabled).toBe(
    true,
  );
  expect(text(clearing.tree)).toContain("Clearing memories…");
  expect(text(memories({ clear: "cleared" }).tree)).toContain(
    "Memories cleared.",
  );
  expect(text(memories({ clear: "failed" }).tree)).toContain(
    "Couldn't clear memories. Try again.",
  );
  expect(text(memories({ clear: "busy" }).tree)).toContain("Try again shortly");
  expect(text(memories().tree)).not.toContain("Clearing");
});

function space(extra: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const tree = draw(SpaceGroup, {
    name: "Family",
    status: "",
    removing: false,
    asking: false,
    onOpen: () => calls.push("open"),
    onAskRemove: () => calls.push("ask"),
    onConfirmRemove: () => calls.push("remove"),
    onCancel: () => calls.push("cancel"),
    ...extra,
  });
  return { calls, tree };
}

test("the Space row names the Space and opens it, and Remove from Space says what it does and asks first", () => {
  useThemeKind("ios-glass");
  const { calls, tree } = space();
  call(pressable(tree, "Space, Family"));
  call(pressable(tree, "Remove from Space"));
  expect(calls).toEqual(["open", "ask"]);
  expect(text(tree)).toContain(
    "Memories from this chat stop being shared with Family members.",
  );
  expect(modal(tree, "Remove from Space?").props.visible).toBe(false);
});

test("the removal confirmation repeats what changes, and Remove or Cancel decide", () => {
  useThemeKind("ios-glass");
  const { calls, tree } = space({ asking: true });
  const dialog = modal(tree, "Remove from Space?");
  expect(dialog.props.visible).toBe(true);
  expect(text(dialog)).toContain(
    "Memories from this chat stop being shared with Family members.",
  );
  call(pressable(dialog, "Remove"));
  call(pressable(dialog, "Cancel"));
  expect(calls).toEqual(["remove", "cancel"]);
});

test("a removal in progress disables the row, and one the server refused replaces the caption with why", () => {
  useThemeKind("ios-glass");
  expect(
    pressable(space({ removing: true }).tree, "Remove from Space").props
      .disabled,
  ).toBe(true);
  const refused = space({
    status: "You can no longer change this group.",
  }).tree;
  expect(listText(refused)).toContain("You can no longer change this group.");
  expect(listText(refused)).not.toContain("stop being shared");
});

function source(
  features: r<Record<string, unknown>>,
  extra: r<Record<string, unknown>> = {},
) {
  const calls: string[] = [];
  const tree = draw(SourceGroups, {
    features,
    network: "whatsapp",
    title: "Tan family",
    exit: "idle",
    report: "idle",
    asking: null,
    onAsk: (action: string) => calls.push(`ask ${action}`),
    onConfirm: (action: string) => calls.push(`confirm ${action}`),
    onCancel: () => calls.push("cancel"),
    ...extra,
  });
  return { calls, tree };
}

test("a source that reports nothing adds nothing, and what the person has of their own still shows", () => {
  useThemeKind("ios-glass");
  const empty = source(
    {},
    { children: createElement("View", { testID: "own" }) },
  );
  expect(nodes(empty.tree, "Pressable")).toHaveLength(0);
  expect(nodes(empty.tree, "Modal")).toHaveLength(0);
  expect(text(empty.tree)).toBe("");
  expect(
    nodes(empty.tree, "View").some(
      (node: r<Node>) => node.props.testID === "own",
    ),
  ).toBe(true);
});

test("each setting the source reports gets its row, in the source's words, and none else does", () => {
  useThemeKind("ios-glass");
  const invited: string[] = [];
  const all = source({
    description: "Sunday lunch, clinic runs and family news.",
    disappearing: "Off",
    encryption: "Messages are end-to-end encrypted",
    permissions: "Only admins can change this. Mum is an admin.",
    invite: () => invited.push("link"),
  });
  const words = text(all.tree);
  for (const line of [
    "Group description",
    "Sunday lunch, clinic runs and family news.",
    "Disappearing messages",
    "Off",
    "Encryption",
    "Messages are end-to-end encrypted",
    "Group permissions",
    "Only admins can change this. Mum is an admin.",
    "Invite via link",
  ])
    expect(words).toContain(line);
  call(pressable(all.tree, "Invite via link"));
  expect(invited).toEqual(["link"]);
  // Reported information is not an action: only the invite link takes a press.
  expect(nodes(all.tree, "Pressable")).toHaveLength(1);
  expect(symbols(all.tree, "lock")).toHaveLength(1);
  const partial = source({ disappearing: "24 hours" });
  expect(text(partial.tree)).toContain("24 hours");
  for (const missing of [
    "Group description",
    "Encryption",
    "Group permissions",
    "Invite via link",
    "Exit group",
    "Report group",
  ])
    expect(text(partial.tree)).not.toContain(missing);
});

test("the description sits above the person's own groups and the settings below them", () => {
  useThemeKind("ios-glass");
  const tree = source(
    { description: "About us", disappearing: "Off" },
    { children: createElement("Text", { children: "OWN GROUPS" }) },
  ).tree;
  const words = text(tree);
  expect(words.indexOf("About us")).toBeLessThan(words.indexOf("OWN GROUPS"));
  expect(words.indexOf("OWN GROUPS")).toBeLessThan(
    words.indexOf("Disappearing messages"),
  );
});

test("Exit group and Report group exist only where the source supports them, and ask first in the source app's name", () => {
  useThemeKind("ios-glass");
  const exitOnly = source({ exit: async () => undefined });
  expect(text(exitOnly.tree)).toContain("Exit group");
  expect(text(exitOnly.tree)).not.toContain("Report group");
  expect(nodes(exitOnly.tree, "ConfirmationDialog")).toHaveLength(1);
  const both = source({
    exit: async () => undefined,
    report: async () => undefined,
  });
  call(pressable(both.tree, "Exit group"));
  call(pressable(both.tree, "Report group"));
  expect(both.calls).toEqual(["ask exit", "ask report"]);
  expect(symbols(both.tree, "exit")).toHaveLength(1);
  expect(symbols(both.tree, "report")).toHaveLength(1);
  expect(modal(both.tree, "Exit Tan family?").props.visible).toBe(false);
  expect(modal(both.tree, "Report this group?").props.visible).toBe(false);
});

test("the Exit confirmation names the chat and the app, and Exit or Cancel decide", () => {
  useThemeKind("ios-glass");
  const features = {
    exit: async () => undefined,
    report: async () => undefined,
  };
  const { calls, tree } = source(features, { asking: "exit" });
  const dialog = modal(tree, "Exit Tan family?");
  expect(dialog.props.visible).toBe(true);
  expect(text(dialog)).toContain(
    "You will leave this group on WhatsApp and stop receiving its messages.",
  );
  expect(modal(tree, "Report this group?").props.visible).toBe(false);
  call(pressable(dialog, "Exit"));
  call(pressable(dialog, "Cancel"));
  expect(calls).toEqual(["confirm exit", "cancel"]);
});

test("the Report confirmation says the group is not told, in the source app's name", () => {
  useThemeKind("ios-glass");
  const features = {
    exit: async () => undefined,
    report: async () => undefined,
  };
  const { calls, tree } = source(features, {
    asking: "report",
    network: "instagram",
  });
  const dialog = modal(tree, "Report this group?");
  expect(dialog.props.visible).toBe(true);
  expect(text(dialog)).toContain(
    "The report goes to Instagram. Nobody in the group is told.",
  );
  call(pressable(dialog, "Report"));
  call(pressable(dialog, "Cancel"));
  expect(calls).toEqual(["confirm report", "cancel"]);
});

test("after Exit or Report the row says what happened, and a failure says to try again", () => {
  useThemeKind("ios-glass");
  const features = {
    exit: async () => undefined,
    report: async () => undefined,
  };
  const done = source(features, { exit: "done", report: "done" });
  expect(text(done.tree)).toContain("You left this group");
  expect(text(done.tree)).toContain("Report sent to WhatsApp");
  expect(text(done.tree)).not.toContain("Exit group");
  expect(text(done.tree)).not.toContain("Report group");
  expect(symbols(done.tree, "check")).toHaveLength(2);
  const pending = source(features, { exit: "pending" });
  expect(pressable(pending.tree, "Exit group").props.disabled).toBe(true);
  expect(pressable(pending.tree, "Report group").props.disabled).toBe(false);
  expect(text(source(features, { exit: "failed" }).tree)).toContain(
    "Couldn't leave the group. Try again.",
  );
  expect(text(source(features, { report: "failed" }).tree)).toContain(
    "Couldn't send the report. Try again.",
  );
});

test("the screen ends with a caption naming the source app, and nothing draws a shadow or border on either platform", () => {
  for (const kind of ["ios-glass", "android"] as const) {
    useThemeKind(kind);
    expect(text(draw(SourceCaption, { network: "whatsapp" }))).toBe(
      "Options follow what WhatsApp supports for this chat.",
    );
    expect(text(draw(SourceCaption, { network: "facebook_messenger" }))).toBe(
      "Options follow what Messenger supports for this chat.",
    );
    for (const tree of [
      header(),
      actions().tree,
      memories().tree,
      space().tree,
      source({ description: "About", exit: async () => undefined }).tree,
    ])
      expect(decorations(tree)).toEqual([]);
  }
});

test("on Android the groups are the same rows, as tonal segments", () => {
  useThemeKind("android");
  expect(text(memories().tree)).toContain("Clear all memories");
  expect(text(space().tree)).toContain("Remove from Space");
  expect(nodes(actions().tree, "GlassView")).toHaveLength(0);
});
