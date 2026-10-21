import { expect, test } from "bun:test";
import "./ui.support";
import { formRows, pressRow, rowOf, said } from "./space-native.support";
import { feature } from "./chats.support";
import { NO_FEATURES } from "./chat-features.support";
import {
  decorations,
  draw,
  everyNode,
  nodes,
  symbols,
  useThemeKind,
  type ThemeKind,
} from "./ui.support";
import { sourceFeaturesOf } from "../../../packages/client/messenger/src/features/chat-settings/features";

// The chat's Privacy & Security section (C137): the source's privacy settings,
// then clearing the chat's memories and removing it from its Space, each asking
// first. The view is render-only; the section's hooks feed it.

const PrivacyView = await feature(
  "chat-settings/components/PrivacyView.tsx",
  "PrivacyView",
);

const noop = () => undefined;
/** The platform's own wait, which a busy row shows at its end. */
const spinner = (kind: ThemeKind) =>
  kind === "ios" ? "ProgressView" : "CircularProgress";
const KINDS: ThemeKind[] = ["ios", "android"];
const SOURCE = {
  disappearing: "Off",
  encryption: "Messages are end-to-end encrypted",
};

function privacy(extra: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const tree = draw(PrivacyView, {
    features: SOURCE,
    memories: {
      count: { kind: "ready", count: 12, more: false },
      clear: "idle",
      cleared: null,
      onAskClear: () => calls.push("clear"),
    },
    space: {
      name: "Family",
      status: "",
      removing: false,
      onAskRemove: () => calls.push("remove"),
    },
    ...extra,
  });
  return { calls, tree };
}

const memoriesWith = (extra: r<Record<string, unknown>>) => ({
  count: { kind: "ready", count: 12, more: false },
  clear: "idle",
  cleared: null,
  onAskClear: noop,
  ...extra,
});

test("Privacy & Security is a headed section: the source's settings first, then Clear all memories and Remove from Space, which ask first", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { calls, tree } = privacy();
    expect(said(tree)).toContain("Privacy & Security");
    expect(formRows(tree).map((row) => row.label)).toEqual([
      "Disappearing messages, Off",
      "Encryption, Messages are end-to-end encrypted",
      "Clear all memories",
      "Remove from Space",
    ]);
    pressRow(tree, "Clear all memories");
    pressRow(tree, "Remove from Space");
    expect(calls).toEqual(["clear", "remove"]);
    // What the source reports is information, not an action.
    expect(
      rowOf(tree, "Encryption, Messages are end-to-end encrypted").press,
    ).toBeUndefined();
    expect(symbols(tree, "lock")).toHaveLength(1);
    expect(symbols(tree, "trash")).toHaveLength(1);
    // The caption says what removing does.
    expect(said(tree)).toContain(
      "Memories from this chat stop being shared with Family members.",
    );
    // Nothing is asked by the view itself: the section asks, in the app's dialog.
    expect(nodes(tree, "ConfirmationDialog")).toHaveLength(0);
    expect(nodes(tree, "AlertDialog")).toHaveLength(0);
    expect(decorations(tree)).toEqual([]);
  }
});

test("each row is there only when it applies, and a chat with none has no section", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    // Signed out, in no Space, and a source that reports nothing.
    const none = draw(PrivacyView, {
      features: {},
      memories: null,
      space: null,
    });
    expect(everyNode(none)).toHaveLength(0);
    // Nothing to clear: no Clear row, and no section if nothing else is there.
    const nothing = draw(PrivacyView, {
      features: {},
      memories: memoriesWith({
        count: { kind: "ready", count: 0, more: false },
      }),
      space: null,
    });
    expect(everyNode(nothing)).toHaveLength(0);
    const unread = privacy({
      features: {},
      memories: memoriesWith({ count: { kind: "loading" } }),
    });
    expect(formRows(unread.tree).map((row) => row.label)).toEqual([
      "Remove from Space",
    ]);
    const signedOut = privacy({ memories: null, space: null });
    expect(formRows(signedOut.tree).map((row) => row.label)).toEqual([
      "Disappearing messages, Off",
      "Encryption, Messages are end-to-end encrypted",
    ]);
    expect(said(signedOut.tree)).not.toContain("stop being shared");
    // A count that is not exact still has something to clear.
    const long = privacy({
      features: {},
      space: null,
      memories: memoriesWith({
        count: { kind: "ready", count: 50, more: true },
      }),
    });
    expect(formRows(long.tree).map((row) => row.label)).toEqual([
      "Clear all memories",
    ]);
  }
});

test("the source's privacy settings come from what it reports", () => {
  useThemeKind("ios");
  const features = sourceFeaturesOf(
    {
      ...NO_FEATURES,
      disappearing: { timerMs: 604_800_000, options: [] },
      encryption: "end_to_end",
    },
    { invite: noop, exit: () => Promise.resolve() },
  );
  const tree = draw(PrivacyView, { features, memories: null, space: null });
  expect(formRows(tree).map((row) => row.label)).toEqual([
    "Disappearing messages, 7 days",
    "Encryption, Messages are end-to-end encrypted",
  ]);
});

test("while memories clear a waiting row says so with how many are gone, in place of a caption, and the Clear row is disabled", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const clearing = privacy({
      features: {},
      space: null,
      memories: memoriesWith({ clear: "clearing" }),
    });
    expect(formRows(clearing.tree).map((row) => row.label)).toEqual([
      "Clearing memories…",
      "Clear all memories",
    ]);
    expect(rowOf(clearing.tree, "Clear all memories").disabled).toBe(true);
    // The row is a wait and nothing to press; the server does not say how many there are in all, so it has no bar to fill.
    expect(rowOf(clearing.tree, "Clearing memories…").press).toBeUndefined();
    expect(nodes(clearing.tree, spinner(kind))).toHaveLength(1);
    expect(nodes(clearing.tree, "LinearProgress")).toHaveLength(0);
    expect(said(clearing.tree)).not.toContain("cleared");
    // How far the clear has got is the waiting row's own line, and the caption does not repeat the wait.
    const counted = privacy({
      features: {},
      space: null,
      memories: memoriesWith({ clear: "clearing", cleared: 1200 }),
    });
    expect(formRows(counted.tree).map((row) => row.label)).toEqual([
      "Clearing memories…, 1,200 cleared",
      "Clear all memories",
    ]);
    expect(said(counted.tree)).toContain("1,200 cleared");
    expect(said(counted.tree).match(/Clearing memories…/g)).toHaveLength(1);
    expect(said(counted.tree)).not.toContain("Memories cleared.");
    // A clear that has not removed any yet says no count.
    const none = privacy({
      features: {},
      space: null,
      memories: memoriesWith({ clear: "clearing", cleared: 0 }),
    });
    expect(said(none.tree)).not.toContain("0 cleared");
    // A clear runs even once the count reads none left.
    const emptied = privacy({
      features: {},
      space: null,
      memories: memoriesWith({
        clear: "clearing",
        count: { kind: "ready", count: 0, more: false },
      }),
    });
    expect(rowOf(emptied.tree, "Clear all memories").disabled).toBe(true);
    // Once it ends the waiting row goes, and the Clear row is there to use again.
    const ended = privacy({
      features: {},
      space: null,
      memories: memoriesWith({ clear: "failed" }),
    });
    expect(formRows(ended.tree).map((row) => row.label)).toEqual([
      "Clear all memories",
    ]);
    expect(rowOf(ended.tree, "Clear all memories").disabled).toBe(false);
    expect(nodes(ended.tree, spinner(kind))).toHaveLength(0);
  }
});

test("when a clear ends the caption says how it went beside what removing from the Space does, and an idle one says nothing", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const ended = (clear: string) =>
      said(privacy({ memories: memoriesWith({ clear }) }).tree);
    expect(ended("cleared")).toContain("Memories cleared.");
    expect(ended("cleared")).toContain("stop being shared with Family members");
    expect(ended("failed")).toContain("Couldn't clear memories. Try again.");
    expect(ended("busy")).toContain("Try again shortly");
    expect(ended("idle")).not.toContain("Clearing");
    expect(ended("idle")).not.toContain("cleared");
    expect(nodes(privacy().tree, spinner(kind))).toHaveLength(0);
  }
});

test("a removal in progress disables its row and shows its spinner, and one the server refused replaces the caption with why", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const removing = privacy({
      features: {},
      memories: null,
      space: { name: "Family", status: "", removing: true, onAskRemove: noop },
    });
    expect(rowOf(removing.tree, "Remove from Space").disabled).toBe(true);
    expect(nodes(removing.tree, spinner(kind))).toHaveLength(1);
    const refused = privacy({
      space: {
        name: "Family",
        status: "You can no longer change this Space.",
        removing: false,
        onAskRemove: noop,
      },
    }).tree;
    expect(said(refused)).toContain("You can no longer change this Space.");
    expect(said(refused)).not.toContain("stop being shared");
    expect(nodes(refused, spinner(kind))).toHaveLength(0);
  }
});
