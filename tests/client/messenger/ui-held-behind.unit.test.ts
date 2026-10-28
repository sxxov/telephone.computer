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
