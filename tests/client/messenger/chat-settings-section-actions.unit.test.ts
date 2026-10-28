import { expect, test } from "bun:test";
import "./ui.support";
import { formRows, pressRow, rowOf, said } from "./space-native.support";
import { feature } from "./chats.support";
import { rawText } from "./ui-nodes.support";
import {
  decorations,
  draw,
  nodes,
  symbols,
  useThemeKind,
  type ThemeKind,
} from "./ui.support";

// Clear all memories ends the Memories section and Remove from Space ends the
// Space section (ui.md 3.5), each asking first. The views are render-only; the
// sections' hooks feed them.

const MemoriesView = await feature(
  "chat-settings/components/MemoriesView.tsx",
  "MemoriesView",
);
const SpaceView = await feature(
  "chat-settings/components/SpaceView.tsx",
  "SpaceView",
);

const noop = () => undefined;
/** The platform's own wait, which a busy row shows at its end. */
const spinner = (kind: ThemeKind) =>
  kind === "ios" ? "ProgressView" : "LoadingIndicator";
const KINDS: ThemeKind[] = ["ios", "android"];

function memories(extra: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const tree = draw(MemoriesView, {
    count: { kind: "ready", count: 12, more: false },
    onOpen: () => calls.push("open"),
    clear: {
      step: "idle",
      cleared: null,
      onAskClear: () => calls.push("clear"),
    },
    ...extra,
  });
  return { calls, tree };
}

const clearWith = (extra: r<Record<string, unknown>>) => ({
  step: "idle",
  cleared: null,
  onAskClear: noop,
  ...extra,
});

function space(extra: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const tree = draw(SpaceView, {
    name: "Family",
    onOpen: () => calls.push("open"),
    removal: {
      status: "",
      removing: false,
      onAskRemove: () => calls.push("remove"),
    },
    ...extra,
  });
  return { calls, tree };
}

test("Clear all memories is the last row of the Memories section, destructive, and asks first", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { calls, tree } = memories();
    expect(said(tree)).toContain("Memories");
    expect(formRows(tree).map((row) => row.label)).toEqual([
      "View memories, 12",
      "Clear all memories",
    ]);
    pressRow(tree, "Clear all memories");
    expect(calls).toEqual(["clear"]);
    expect(symbols(tree, "trash")).toHaveLength(1);
    // Nothing is asked by the view itself: the section asks, in the app's dialog.
    expect(nodes(tree, "ConfirmationDialog")).toHaveLength(0);
    expect(nodes(tree, "AlertDialog")).toHaveLength(0);
    expect(decorations(tree)).toEqual([]);
  }
});

test("Clear all memories is there only when there is something to clear, and a phone with no account has no row", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const labels = (extra: r<Record<string, unknown>>) =>
      formRows(memories(extra).tree).map((row) => row.label);
    expect(labels({ count: { kind: "ready", count: 0, more: false } })).toEqual(
      ["View memories, 0"],
    );
    expect(labels({ count: { kind: "loading" } })).toEqual(["View memories"]);
    // A count that is not exact still has something to clear.
    expect(labels({ count: { kind: "ready", count: 50, more: true } })).toEqual(
      ["View memories, 50+", "Clear all memories"],
    );
    expect(labels({ clear: null })).toEqual(["View memories, 12"]);
  }
});

test("while memories clear a waiting row says so with how many are gone, in place of a caption, and the Clear row is disabled", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const clearing = memories({ clear: clearWith({ step: "clearing" }) });
    expect(formRows(clearing.tree).map((row) => row.label)).toEqual([
      "View memories, 12",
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
    const counted = memories({
      clear: clearWith({ step: "clearing", cleared: 1200 }),
    });
    expect(formRows(counted.tree).map((row) => row.label)).toEqual([
      "View memories, 12",
      "Clearing memories…, 1,200 cleared",
      "Clear all memories",
    ]);
    expect(said(counted.tree).match(/Clearing memories…/g)).toHaveLength(1);
    expect(said(counted.tree)).not.toContain("Memories cleared.");
    // A clear that has not removed any yet says no count.
    const none = memories({
      clear: clearWith({ step: "clearing", cleared: 0 }),
    });
    expect(said(none.tree)).not.toContain("0 cleared");
    // A clear runs even once the count reads none left.
    const emptied = memories({
      clear: clearWith({ step: "clearing" }),
      count: { kind: "ready", count: 0, more: false },
    });
    expect(rowOf(emptied.tree, "Clear all memories").disabled).toBe(true);
    // Once it ends the waiting row goes, and the Clear row is there to use again.
    const ended = memories({ clear: clearWith({ step: "failed" }) });
    expect(formRows(ended.tree).map((row) => row.label)).toEqual([
      "View memories, 12",
      "Clear all memories",
    ]);
    expect(rowOf(ended.tree, "Clear all memories").disabled).toBe(false);
    expect(nodes(ended.tree, spinner(kind))).toHaveLength(0);
  }
});

test("when a clear ends the caption under the section says how it went, and an idle one says nothing", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const ended = (step: string) =>
      said(memories({ clear: clearWith({ step }) }).tree);
    expect(ended("cleared")).toContain("Memories cleared.");
    expect(ended("failed")).toContain("Couldn't clear memories. Try again.");
    expect(ended("busy")).toContain("Try again shortly");
    expect(ended("idle")).not.toContain("Clearing");
    expect(ended("idle")).not.toContain("cleared");
    expect(nodes(memories().tree, spinner(kind))).toHaveLength(0);
  }
});

test("Remove from Space is the last row of the Space section, destructive, with the caption of what it does, and asks first", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { calls, tree } = space();
    expect(said(tree)).toContain("Space");
    expect(formRows(tree).map((row) => row.label)).toEqual([
      "View Space, Family",
      "Remove from Space",
    ]);
    pressRow(tree, "Remove from Space");
    expect(calls).toEqual(["remove"]);
    expect(symbols(tree, "trash")).toHaveLength(0);
    expect(said(tree)).toContain(
      "Memories from this chat stop being shared with Family members.",
    );
    expect(nodes(tree, "ConfirmationDialog")).toHaveLength(0);
    expect(nodes(tree, "AlertDialog")).toHaveLength(0);
    expect(decorations(tree)).toEqual([]);
  }
});

test("the caption keeps the Space's name together: its spaces are no-break spaces, so the line wraps around the name", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { tree } = space({ name: "Falcon team" });
    // `said` reads a no-break space as a plain one, so the raw text and footers are read here.
    const raw = [
      rawText(tree),
      ...nodes(tree, "Section").map((section) => rawText(section.props.footer)),
    ].join("\n");
    expect(raw).toContain("stop being shared with Falcon\u00A0team");
    expect(raw).not.toContain("shared with Falcon team");
  }
});

test("a removal in progress disables its row and shows its spinner, and one the server refused replaces the caption with why", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const removing = space({
      removal: { status: "", removing: true, onAskRemove: noop },
    });
    expect(rowOf(removing.tree, "Remove from Space").disabled).toBe(true);
    expect(nodes(removing.tree, spinner(kind))).toHaveLength(1);
    const refused = space({
      removal: {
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
