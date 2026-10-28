import { expect, test } from "bun:test";
import "./ui.support";
import { formRows, pressRow, rowOf, said } from "./space-native.support";
import { feature } from "./chats.support";
import {
  decorations,
  draw,
  env,
  everyNode,
  styleOf,
  loadSource,
  load,
  logos,
  modifierOf,
  mount,
  nodes,
  symbols,
  text,
  useThemeKind,
  type Node,
  type ThemeKind,
} from "./ui.support";
import type {
  ConfirmOptions,
  DialogRequest,
} from "../../../packages/client/messenger/src/ui/overlays/dialogs";
import {
  clearMemoriesQuestion,
  exitQuestion,
  removeFromSpaceQuestion,
  reportQuestion,
} from "../../../packages/client/messenger/src/features/chat-settings/confirmations";
import { detailText } from "../../../packages/client/messenger/src/features/chat-settings/text";

// The chat settings as a native form (ui.md 3.5, C132): what each row says and
// does, the confirmation behind every action that cannot be undone, and which
// source rows exist. The views are render-only; the sections' hooks feed them.

const dir = "chat-settings/components";
// The app's dialogs come with the kit's barrel, which needs the mocks of `ui.support` first.
const askFirst = (await loadSource(
  "features/chat-settings/ask.ts",
  "askFirst",
)) as unknown as (question: r<ConfirmOptions>, go: () => void) => void;
const dialogSlot = (await loadSource(
  "ui/overlays/dialogs.ts",
  "dialogSlot",
)) as unknown as DialogSlot;
const FormScreen = await load("screens/FormScreen.tsx", "FormScreen");
const MemoriesView = await feature(`${dir}/MemoriesView.tsx`, "MemoriesView");
const SpaceView = await feature(`${dir}/SpaceView.tsx`, "SpaceView");
const AboutView = await feature(`${dir}/SourceViews.tsx`, "AboutView");
const SettingsView = await feature(`${dir}/SourceViews.tsx`, "SettingsView");
const LeaveView = await feature(`${dir}/SourceViews.tsx`, "LeaveView");
const CaptionView = await feature(`${dir}/SourceViews.tsx`, "CaptionView");

const useAnnounce = (await loadSource(
  "ui/hooks/useAnnounce.ts",
  "useAnnounce",
)) as unknown as (
  message: string | null | undefined,
  announce: (message: string) => void,
) => void;

/** The dialog service's slot: what the host would draw, and the way to watch it. */
type DialogSlot = {
  subscribe(listener: (request: r<DialogRequest> | null) => void): () => void;
};

const noop = () => undefined;
const KINDS: ThemeKind[] = ["ios", "android"];

/** The profile as `useChatProfile` gives it to the form: the chat's words, its source's badge, and the two actions. */
function header(extra: r<Record<string, unknown>> = {}, busy = false) {
  const calls: string[] = [];
  const tree = draw(FormScreen, {
    profile: {
      name: "Tan family",
      subtitle: detailText("whatsapp", null),
      badge: "whatsapp",
      actions: [
        {
          key: "search",
          label: "Search",
          icon: "search",
          onPress: () => calls.push("search"),
        },
        {
          key: "open",
          label: "Open in app",
          icon: "openInApp",
          accessibilityLabel: "Open WhatsApp",
          disabled: busy,
          onPress: () => calls.push("open"),
        },
      ],
      ...extra,
    },
    children: null,
  });
  return { calls, tree };
}

/** The form's native tiles under the photo, as a screen reader names them. */
function tiles(tree: unknown, kind: ThemeKind) {
  return kind === "ios"
    ? nodes(tree, "SwiftButton").map((node: r<Node>) => ({
        label: String(modifierOf(node, "accessibilityLabel").label),
        disabled: modifierOf(node, "disabled").disabled === true,
        press: node.props.onPress as () => void,
      }))
    : nodes(tree, "FilledTonalButton").map((node: r<Node>) => ({
        label: String(modifierOf(node, "semantics").contentDescription),
        disabled: node.props.enabled === false,
        press: node.props.onClick as () => void,
      }));
}

/** The photo, name and subtitle, which the form hosts as one view. */
function hosted(tree: unknown, kind: ThemeKind): Node {
  return nodes(
    tree,
    kind === "ios" ? "SwiftRNHostView" : "ComposeRNHostView",
  )[0]!;
}

test("the header is the chat's photo with its monogram, its name as a heading, and the member count under it, with the source app's badge on the photo's corner and nowhere else", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { tree } = header({ subtitle: detailText("whatsapp", 6) });
    const face = hosted(tree, kind);
    expect(text(face)).toContain("TF");
    const [name] = nodes(face, "Text").filter(
      (node: r<Node>) => node.props.accessibilityRole === "header",
    );
    expect(text(name!)).toBe("Tan family");
    expect(text(face)).toContain("6 members");
    // One badge, drawn with the photo; the lines of words under the photo carry none (R3-39).
    expect(logos(tree)).toEqual(["whatsapp"]);
    const words = nodes(face, "View").find(
      (node: r<Node>) =>
        nodes(node, "Text").length === 2 &&
        text(node) === "Tan family6 members",
    );
    expect(words).toBeDefined();
    expect(logos(words)).toEqual([]);
    expect(decorations(tree)).toEqual([]);
  }
});

test("until the read model gives the group's size the line names the source app, and a chat without a badge draws none", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    expect(text(hosted(header().tree, kind))).toContain("WhatsApp");
    expect(text(hosted(header().tree, kind))).not.toContain("members");
    expect(
      text(
        hosted(
          header({
            subtitle: detailText("instagram", null),
            badge: "instagram",
          }).tree,
          kind,
        ),
      ),
    ).toContain("Instagram");
    expect(
      text(hosted(header({ subtitle: detailText("whatsapp", 1) }).tree, kind)),
    ).toContain("1 member");
    // Without the chat's photo the profile draws its monogram, and with no badge no logo.
    expect(logos(header({ badge: undefined }).tree)).toEqual([]);
  }
});

test("Search and Open in app are tiles under the photo on both platforms, not bar buttons, and each runs its own action", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { calls, tree } = header();
    const drawn = tiles(tree, kind);
    // What a screen reader says: the second tile names the app it opens.
    expect(drawn.map((tile) => tile.label)).toEqual([
      "Search",
      "Open WhatsApp",
    ]);
    // What the tile shows is the short word, under the photo and the words.
    const shown = text(tree);
    expect(shown).toContain("Open in app");
    expect(shown.indexOf("Tan family")).toBeLessThan(shown.indexOf("Search"));
    expect(shown.indexOf("WhatsApp")).toBeLessThan(shown.indexOf("Search"));
    for (const tile of drawn) tile.press();
    expect(calls).toEqual(["search", "open"]);
    expect(nodes(tree, "Stack.Toolbar.Button")).toHaveLength(0);
    expect(nodes(tree, "Stack.Toolbar")).toHaveLength(0);
    // The form holds no Mute while the phone keeps no mute state per chat.
    expect(symbols(tree, "mute")).toHaveLength(0);
    expect(shown).not.toContain("Mute");
  }
});

test("while the source app opens its tile is disabled and Search is not, and an app that is ready opens", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const opening = header({}, true);
    expect(tiles(opening.tree, kind).map((tile) => tile.disabled)).toEqual([
      false,
      true,
    ]);
    expect(tiles(header().tree, kind).map((tile) => tile.disabled)).toEqual([
      false,
      false,
    ]);
    // What went wrong is the snackbar's to say, so the form draws no line of its own.
    expect(text(opening.tree)).not.toContain("Opening");
    expect(text(opening.tree)).not.toContain("installed");
  }
});

function memories(extra: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const tree = draw(MemoriesView, {
    count: { kind: "ready", count: 12, more: false },
    onOpen: () => calls.push("open"),
    clear: null,
    ...extra,
  });
  return { calls, tree };
}

test("Memories is a headed section whose first row, View memories, shows how many there are and opens them in Search", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { calls, tree } = memories();
    expect(said(tree)).toContain("Memories");
    expect(formRows(tree).map((row) => row.label)).toEqual([
      "View memories, 12",
    ]);
    pressRow(tree, "View memories, 12");
    expect(calls).toEqual(["open"]);
    expect(symbols(tree, "memory")).toHaveLength(1);
    // Clear all memories ends the section for a phone with an account (chat-settings-section-actions tests).
    expect(said(tree)).not.toContain("Clear");
    // A count that is not read shows no value, and a longer list reads as at least that many.
    const loading = memories({ count: { kind: "loading" } });
    expect(formRows(loading.tree).map((row) => row.label)).toEqual([
      "View memories",
    ]);
    const long = memories({ count: { kind: "ready", count: 50, more: true } });
    expect(formRows(long.tree).map((row) => row.label)).toEqual([
      "View memories, 50+",
    ]);
  }
});

/** The dialog on screen, as the host would draw it; null when there is none. */
function onScreen(): r<DialogRequest> | null {
  const seen: { request: r<DialogRequest> | null } = { request: null };
  dialogSlot.subscribe((request) => {
    seen.request = request;
  })();
  return seen.request;
}

/** Lets the answer of a dialog reach the code that asked: it follows in a few turns of the microtask queue. */
const settle = async () => {
  for (let turn = 0; turn < 3; turn++) await Promise.resolve();
};

/** Asks the question as a section does, and answers it: what the dialog said, what ran, and whether it went away. */
async function asked(
  question: r<ConfirmOptions>,
  answer: "cancel" | "confirm",
) {
  const ran: string[] = [];
  askFirst(question, () => ran.push("go"));
  const request = onScreen()!;
  const shown = {
    title: request.title,
    message: request.message,
    actions: request.actions.map((action) => ({
      label: action.label,
      tone: action.tone,
    })),
    cancelLabel: request.cancelLabel,
  };
  if (answer === "cancel") request.onCancel();
  else request.actions[0]!.run("");
  await settle();
  return { shown, ran, gone: onScreen() === null };
}

test("the clear confirmation names the memories and the chat, Clear is the destructive choice, and Cancel runs nothing", async () => {
  const question = clearMemoriesQuestion(
    { kind: "ready", count: 12, more: false },
    "Tan family",
  );
  expect(question).toEqual({
    title: "Clear all memories?",
    message:
      "The 12 memories from Tan family will no longer be used for suggestions.",
    confirmLabel: "Clear",
    tone: "destructive",
  });
  const cancelled = await asked(question, "cancel");
  expect(cancelled.shown).toEqual({
    title: "Clear all memories?",
    message:
      "The 12 memories from Tan family will no longer be used for suggestions.",
    actions: [{ label: "Clear", tone: "destructive" }],
    cancelLabel: "Cancel",
  });
  expect(cancelled.ran).toEqual([]);
  expect(cancelled.gone).toBe(true);
  const confirmed = await asked(question, "confirm");
  expect(confirmed.ran).toEqual(["go"]);
  expect(confirmed.gone).toBe(true);
  // A count that is not exact is not named.
  expect(
    clearMemoriesQuestion({ kind: "ready", count: 50, more: true }, "Tan")
      .message,
  ).toBe("The memories from Tan will no longer be used for suggestions.");
});

function space(extra: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const tree = draw(SpaceView, {
    name: "Family",
    onOpen: () => calls.push("open"),
    removal: { status: "", removing: false, onAskRemove: () => undefined },
    ...extra,
  });
  return { calls, tree };
}

test("View memories and View Space are information and navigation rows: the quiet tile, never the accent's, which marks only a row that adds (AD2-2)", () => {
  useThemeKind("android");
  const accent = (tree: unknown) =>
    everyNode(tree)
      .map((node: r<Node>) => styleOf(node).backgroundColor)
      .includes(env.theme.color.state.selected);
  expect(accent(memories().tree)).toBe(false);
  expect(accent(space().tree)).toBe(false);
  useThemeKind("ios");
});

test("Space is a headed section whose first row, View Space, names the Space and opens it", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { calls, tree } = space();
    expect(said(tree)).toContain("Space");
    expect(formRows(tree).map((row) => row.label)).toEqual([
      "View Space, Family",
      "Remove from Space",
    ]);
    pressRow(tree, "View Space, Family");
    expect(calls).toEqual(["open"]);
  }
});

test("the removal confirmation repeats what changes, Remove is the destructive choice, and only Remove runs the removal", async () => {
  const question = removeFromSpaceQuestion("Family");
  expect(question).toEqual({
    title: "Remove from Space?",
    message: "Memories from this chat stop being shared with Family members.",
    confirmLabel: "Remove",
    tone: "destructive",
  });
  const cancelled = await asked(question, "cancel");
  expect(cancelled.shown.actions).toEqual([
    { label: "Remove", tone: "destructive" },
  ]);
  expect(cancelled.ran).toEqual([]);
  expect((await asked(question, "confirm")).ran).toEqual(["go"]);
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
    // Disappearing messages and encryption are privacy settings, in Privacy & Security.
    const all = draw(SettingsView, {
      features: {
        disappearing: "Off",
        encryption: "Messages are end-to-end encrypted",
        permissions: "Only admins can change this. Mum is an admin.",
        invite: () => invited.push("link"),
      },
    });
    expect(formRows(all).map((row) => row.label)).toEqual([
      "Group permissions, Only admins can change this. Mum is an admin.",
      "Invite via link",
    ]);
    pressRow(all, "Invite via link");
    expect(invited).toEqual(["link"]);
    // Reported information is not an action: only the invite link takes a press.
    expect(formRows(all).filter((row) => row.press !== undefined)).toHaveLength(
      1,
    );
    expect(symbols(all, "lock")).toHaveLength(0);
    const partial = draw(SettingsView, {
      features: { permissions: "Every member can edit this group's info." },
    });
    expect(formRows(partial).map((row) => row.label)).toEqual([
      "Group permissions, Every member can edit this group's info.",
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

test("the Exit and Report confirmations name the chat and the source app, Exit and Report are the destructive choices, and Cancel runs nothing", async () => {
  const exit = exitQuestion("Tan family", "whatsapp");
  expect(exit).toEqual({
    title: "Exit Tan family?",
    message:
      "You will leave this group on WhatsApp and stop receiving its messages.",
    confirmLabel: "Exit",
    tone: "destructive",
  });
  const report = reportQuestion("instagram");
  expect(report).toEqual({
    title: "Report this group?",
    message: "The report goes to Instagram. Nobody in the group is told.",
    confirmLabel: "Report",
    tone: "destructive",
  });
  for (const question of [exit, report]) {
    const cancelled = await asked(question, "cancel");
    expect(cancelled.shown.actions).toEqual([
      { label: question.confirmLabel, tone: "destructive" },
    ]);
    expect(cancelled.ran).toEqual([]);
    expect((await asked(question, "confirm")).ran).toEqual(["go"]);
  }
});

test("after Exit or Report the row says what happened, a try in flight disables its row, and a failure says to try again", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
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
    expect(
      nodes(pending.tree, kind === "ios" ? "ProgressView" : "CircularProgress"),
    ).toHaveLength(1);
    expect(
      said(
        leave(features, { status: "Couldn't leave the group. Try again." })
          .tree,
      ),
    ).toContain("Couldn't leave the group. Try again.");
  }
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
      header().tree,
      memories().tree,
      space().tree,
      draw(SettingsView, { features: { permissions: "Admins only" } }),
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
  screen.update({ message: "Couldn't leave the group. Try again." });
  screen.flush();
  expect(told).toEqual(["Couldn't leave the group. Try again."]);
  // The same words on a later render are not said again.
  screen.update({ message: "Couldn't leave the group. Try again." });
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
    "Couldn't leave the group. Try again.",
    "Couldn't clear memories. Try again.",
  ]);
});
