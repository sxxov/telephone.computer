import { expect, test } from "bun:test";
import {
  decorations,
  draw,
  env,
  load,
  modifierOf,
  nodes,
  styleOf,
  text,
  useThemeKind,
  type Node,
} from "./ui.support";

const ActivityLabel = await load(
  "components/ActivityLabel.tsx",
  "ActivityLabel",
);

// The activity indicator: the system's spinner with the words of what is awaited.

const wait = { label: "Reading chats…" };

test("on iOS it is the system spinner in the tint, then the label, as one busy progress bar for a screen reader", () => {
  useThemeKind("ios-glass");
  const tree = draw(ActivityLabel, wait) as Node;
  expect(tree.props).toMatchObject({
    accessible: true,
    accessibilityRole: "progressbar",
    accessibilityLabel: "Reading chats…",
    accessibilityState: { busy: true },
  });
  // An indeterminate SwiftUI ProgressView: no value, a circular style, the tint.
  const [spinner] = nodes(tree, "ProgressView");
  expect(spinner?.props.value).toBeUndefined();
  expect(modifierOf(spinner!, "progressViewStyle").style).toBe("circular");
  expect(modifierOf(spinner!, "tint").tint).toBe(env.theme.tokens.primary);
  // In a native host of its own, 20 pt square, beside the text.
  expect(nodes(tree, "SwiftHost")).toHaveLength(1);
  expect(styleOf(tree)).toMatchObject({ flexDirection: "row", gap: 8 });
  expect(text(tree)).toBe("Reading chats…");
  expect(decorations(tree)).toEqual([]);
});

test("on Android it is Material's circular progress indicator with no progress, in the primary colour", () => {
  useThemeKind("android");
  const tree = draw(ActivityLabel, wait);
  const [spinner] = nodes(tree, "CircularProgress");
  expect(spinner?.props.progress).toBeUndefined();
  expect(spinner?.props).toMatchObject({
    color: env.theme.tokens.primary,
    strokeWidth: 3,
  });
  expect(modifierOf(spinner!, "size")).toMatchObject({ width: 20, height: 20 });
  expect(nodes(tree, "ComposeHost")).toHaveLength(1);
});

test("the label is body text, or the caption under a list, in the secondary colour; and a screen places it", () => {
  useThemeKind("ios-glass");
  const body = draw(ActivityLabel, wait);
  expect(styleOf(nodes(body, "Text")[0]!)).toMatchObject({
    fontSize: 17,
    color: env.theme.tokens.mutedForeground,
  });
  const caption = draw(ActivityLabel, {
    label: "Loading more chats…",
    role: "caption",
    layout: { margin: 16 },
  });
  expect(styleOf(nodes(caption, "Text")[0]!).fontSize).toBe(13);
  expect(styleOf(caption as Node)).toMatchObject({ margin: 16 });
});
