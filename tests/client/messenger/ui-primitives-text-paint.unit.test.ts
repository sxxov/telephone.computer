import { afterEach, expect, test } from "bun:test";
import { balanceWidth } from "../../../packages/client/messenger/src/lib/tie";
import { SETTLED_TEXTS_MAX } from "../../../packages/client/messenger/src/limits";
import {
  env,
  load,
  mount,
  nodes,
  styleOf,
  useThemeKind,
  type Mounted,
} from "./ui.support";

// A text is painted in its first frame and never hidden while its balance pass runs (UL-71-PUSH-5 N4: a message showed its
// name and its time but no words for a frame). The pass sets it again after it was painted, and a text the kit has
// balanced before is drawn at its settled width at once.

const Text = await load("primitives/index.ts", "Text");

afterEach(() => {
  useThemeKind("ios");
  env.system.os = "ios";
  env.window = { width: 390, height: 800, fontScale: 1 };
});

type Line = { text: string; width: number };

/** What the text drew: its style and the report it asks for. */
function drawnOf(view: Mounted) {
  const drawn = nodes(view.tree, "Text")[0];
  if (drawn === undefined) throw new Error("No text drawn");
  const style = styleOf(drawn) as { opacity?: number; maxWidth?: number };
  return {
    opacity: style.opacity,
    maxWidth: style.maxWidth,
    listening: drawn.props.onTextLayout !== undefined,
  };
}

/** The width the balance pass sets lines to, as a text's style has it (none: undefined). */
function balanced(lines: readonly Line[], last = false): number | undefined {
  return balanceWidth(lines, last) ?? undefined;
}

/** The platform's report of the lines the text was set in. */
function laid(view: Mounted, lines: readonly Line[]): void {
  const report = nodes(view.tree, "Text")[0]?.props.onTextLayout as
    ((event: unknown) => void) | undefined;
  report?.({ nativeEvent: { lines } });
  view.flush();
}

const MESSAGE =
  "Can you send the deck to the client before lunch tomorrow? I will be on the road all morning and offline.";
const UNEVEN: readonly Line[] = [
  { text: "Can you send the deck to the client", width: 300 },
  { text: "before lunch tomorrow? I will", width: 170 },
  { text: "be on the road all morning and\u00a0offline.", width: 310 },
];
const EVEN: readonly Line[] = [
  { text: "Can you send the deck to the client", width: 262 },
  { text: "before lunch tomorrow? I will be", width: 285 },
  { text: "on the road all morning and\u00a0offline.", width: 270 },
];

test("Text: a text that may wrap is painted in its first frame, and through every step of its balance pass (UL-71-PUSH-5 N4)", () => {
  env.window = { ...env.window, width: 401 };
  const view = mount(Text, {
    textStyle: "body",
    message: true,
    children: MESSAGE,
  });
  // Before the platform has said anything: painted, as the platform sets it, with the pass listening.
  expect(drawnOf(view)).toEqual({
    opacity: undefined,
    maxWidth: undefined,
    listening: true,
  });
  view.flush();
  expect(drawnOf(view).opacity).toBeUndefined();
  // The first lines are uneven: it is set again, narrower, and still painted.
  laid(view, UNEVEN);
  expect(drawnOf(view).maxWidth).toBe(balanced(UNEVEN));
  expect(drawnOf(view).opacity).toBeUndefined();
  // The narrower lines are better: kept, painted, and the pass is over.
  laid(view, EVEN);
  expect(drawnOf(view).opacity).toBeUndefined();
  expect(drawnOf(view).maxWidth).toBe(balanced(UNEVEN));
});

test("Text: a text whose pass never reports is painted as the platform sets it, and listens on (nothing waits for it)", async () => {
  env.window = { ...env.window, width: 402 };
  const view = mount(Text, {
    textStyle: "body",
    children:
      "Nobody reports the lines of these words, and they are painted all the same.",
  });
  view.flush();
  await new Promise((resolve) => setTimeout(resolve, 200));
  view.flush();
  expect(drawnOf(view)).toEqual({
    opacity: undefined,
    maxWidth: undefined,
    listening: true,
  });
});

test("Text: words the kit has balanced before are drawn at their settled width in the first frame, also when a recycled row is given them", () => {
  env.window = { ...env.window, width: 403 };
  const first = mount(Text, {
    textStyle: "body",
    message: true,
    children: MESSAGE,
  });
  laid(first, UNEVEN);
  laid(first, EVEN);
  const settled = balanced(UNEVEN);
  expect(drawnOf(first).maxWidth).toBe(settled);
  // Another row with the same words: balanced and painted in its first frame, before any report of its lines.
  const again = mount(Text, {
    textStyle: "body",
    message: true,
    children: MESSAGE,
  });
  expect(drawnOf(again).maxWidth).toBe(settled);
  expect(drawnOf(again).opacity).toBeUndefined();
  // A recycled row that held other words is given these.
  const recycled = mount(Text, {
    textStyle: "body",
    message: true,
    children: "Other words.",
  });
  expect(drawnOf(recycled).maxWidth).toBeUndefined();
  recycled.update({ textStyle: "body", message: true, children: MESSAGE });
  expect(drawnOf(recycled).maxWidth).toBe(settled);
  // A text that has not settled is not taken for one: other words at the same window start as any text does.
  const unknown = mount(Text, {
    textStyle: "body",
    message: true,
    children: `${MESSAGE} Thanks.`,
  });
  expect(drawnOf(unknown)).toEqual({
    opacity: undefined,
    maxWidth: undefined,
    listening: true,
  });
});

test("Text: what a text settled to holds only for its own window, platform and style", () => {
  env.window = { ...env.window, width: 404 };
  const first = mount(Text, {
    textStyle: "body",
    message: true,
    children: MESSAGE,
  });
  laid(first, UNEVEN);
  laid(first, EVEN);
  const props = { textStyle: "body", message: true, children: MESSAGE };
  expect(drawnOf(mount(Text, props)).maxWidth).toBe(balanced(UNEVEN));
  // Another window width, another text size, another style: asked again.
  env.window = { ...env.window, width: 405 };
  expect(drawnOf(mount(Text, props)).maxWidth).toBeUndefined();
  env.window = { ...env.window, width: 404, fontScale: 1.3 };
  expect(drawnOf(mount(Text, props)).maxWidth).toBeUndefined();
  env.window = { ...env.window, fontScale: 1 };
  expect(
    drawnOf(mount(Text, { ...props, textStyle: "supporting" })).maxWidth,
  ).toBeUndefined();
  useThemeKind("android");
  env.system.os = "android";
  expect(drawnOf(mount(Text, props)).maxWidth).toBeUndefined();
});

test("Text: a heading balanced before is drawn balanced at once and does not listen; the memo keeps the newest texts", () => {
  env.window = { ...env.window, width: 406 };
  const heading = (words: string) => ({
    textStyle: "heading",
    align: "center",
    children: words,
  });
  const words = "Your Space makes its memories from the chats you pick";
  const stub: readonly Line[] = [
    { text: "Your Space makes its", width: 385 },
    { text: "memories from the chats", width: 445 },
    { text: "you pick", width: 149 },
  ];
  const first = mount(Text, heading(words));
  laid(first, stub);
  laid(first, [
    { text: "Your Space makes", width: 330 },
    { text: "its memories from", width: 350 },
    { text: "the chats you pick", width: 360 },
  ]);
  const known = mount(Text, heading(words));
  expect(drawnOf(known)).toEqual({
    opacity: undefined,
    maxWidth: balanced(stub, true),
    listening: false,
  });
  // More texts than the memo keeps, each settled on one line: the oldest is forgotten, the newest is kept.
  const oneLine: readonly Line[] = [{ text: "x", width: 1 }];
  for (let n = 0; n <= SETTLED_TEXTS_MAX; n++) {
    const other = mount(Text, heading(`Short heading number ${n} here`));
    laid(other, oneLine);
  }
  expect(drawnOf(mount(Text, heading(words))).listening).toBe(true);
  expect(
    drawnOf(
      mount(Text, heading(`Short heading number ${SETTLED_TEXTS_MAX} here`)),
    ).listening,
  ).toBe(false);
});
