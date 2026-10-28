import { afterEach, expect, test } from "bun:test";
import { createElement, env, loadSource, mount, text } from "./ui.support";

// A screen under another page keeps what it drew (UL-73): Chats drew 5 to 6 times in the half second after a tap, each
// time the conversation's queries refreshed what Chats also reads, and nobody could see it.

const useHeldBehind = (await loadSource(
  "ui/screens/useHeldBehind.ts",
  "useHeldBehind",
)) as unknown as (draw: () => unknown) => unknown;

const Screen = (props: r<Record<string, unknown>>) =>
  useHeldBehind(() => createElement("Text", { children: String(props.label) }));

afterEach(() => {
  env.native.focused = true;
});

test("a screen on top draws what it is given, as it changes", () => {
  const view = mount(Screen, { label: "first" });
  expect(text(view.tree)).toBe("first");
  view.update({ label: "second" });
  expect(text(view.tree)).toBe("second");
});

test("a screen with another page above it keeps what it drew until it is on top again", () => {
  const view = mount(Screen, { label: "first" });
  env.native.focused = false;
  view.update({ label: "second" });
  view.update({ label: "third" });
  expect(text(view.tree)).toBe("first");
  env.native.focused = true;
  view.update({ label: "third" });
  expect(text(view.tree)).toBe("third");
});

test("a page being pushed is not held: it draws every update of its own transition, and is held once it has been on top and is covered", () => {
  // Not focused yet (its push has not ended): every update is drawn.
  env.native.focused = false;
  const view = mount(Screen, { label: "first" });
  view.update({ label: "header and composer" });
  expect(text(view.tree)).toBe("header and composer");
  // Its push ends: it is the top page.
  env.native.focused = true;
  view.update({ label: "settled" });
  expect(text(view.tree)).toBe("settled");
  // Another page opens over it: now it is held.
  env.native.focused = false;
  view.update({ label: "missed while covered" });
  expect(text(view.tree)).toBe("settled");
});
