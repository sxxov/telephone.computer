import { expect, test } from "bun:test";
import {
  call,
  env,
  nodes,
  text,
  useThemeKind,
  type Node,
} from "./conversation.support";
import { createElement, load, mount } from "./ui.support";

const TitleAccount = await load("lists/TitleAccount.tsx", "TitleAccount");

// A chat's account is closing words on its title line, drawn whole or not at
// all (AD0-53): cut short it read "~Ben ·…", a separator with nothing after it.

const WORDS = createElement("Text", { children: "+1 555-010-0006 ~Ben" });
const ACCOUNT = "Work phone";

/** A layout event of a view this wide. */
const sized = (width: number) => ({
  nativeEvent: { layout: { x: 0, y: 0, width, height: 22 } },
});

/** The title line mounted, and its parts' widths reported in the order the device lays them out. */
function line(widths: r<{ line: number; words: number; account: number }>) {
  useThemeKind("ios");
  const rig = mount(TitleAccount, { words: WORDS, account: ACCOUNT, of: "a" });
  const [outer] = nodes(rig.tree, "View");
  call(outer!, "onLayout", sized(widths.line));
  const [hidden] = nodes(rig.tree, "View").filter(
    (node) => node.props.pointerEvents === "none",
  );
  const [words, account] = nodes(hidden, "View").filter(
    (node) => typeof node.props.onLayout === "function",
  );
  call(words!, "onLayout", sized(widths.words));
  call(account!, "onLayout", sized(widths.account));
  rig.update({ words: WORDS, account: ACCOUNT, of: "a" });
  return rig;
}

/** The parts of the visible line, in order: its words, then the account when it is drawn (the hidden copy is the measure). */
function visibleParts(tree: unknown): string[] {
  const [outer] = nodes(tree, "View");
  const children = outer?.props.children as readonly unknown[];
  return children
    .filter(
      (child): child is Node =>
        typeof child === "object" &&
        child !== null &&
        (child as Node).props.pointerEvents !== "none",
    )
    .map((child) => text(child));
}

test("the account follows the words, after a separator, when both fit the line", () => {
  const rig = line({ line: 300, words: 150, account: 90 });
  expect(visibleParts(rig.tree)).toEqual([
    "+1 555-010-0006 ~Ben",
    `· ${ACCOUNT}`,
  ]);
});

test("the account is left out whole when it would be cut short, so no separator stands alone at the line's end", () => {
  const rig = line({ line: 200, words: 150, account: 90 });
  expect(visibleParts(rig.tree)).toEqual(["+1 555-010-0006 ~Ben"]);
});

test("a row a list reuses for another chat measures afresh: the old widths never decide for the new words", () => {
  const rig = line({ line: 300, words: 150, account: 90 });
  rig.update({ words: WORDS, account: ACCOUNT, of: "another chat" });
  expect(visibleParts(rig.tree)).toEqual(["+1 555-010-0006 ~Ben"]);
});

test("the account waits for its measure before it is drawn", () => {
  useThemeKind("ios");
  const rig = mount(TitleAccount, { words: WORDS, account: ACCOUNT, of: "a" });
  expect(visibleParts(rig.tree)).toEqual(["+1 555-010-0006 ~Ben"]);
});

test("the hidden copy of the parts is out of reach of a screen reader and takes no touch", () => {
  const rig = line({ line: 300, words: 150, account: 90 });
  const [hidden] = nodes(rig.tree, "View").filter(
    (node) => node.props.pointerEvents === "none",
  );
  expect(hidden?.props).toMatchObject({
    accessibilityElementsHidden: true,
    importantForAccessibility: "no-hide-descendants",
  });
  expect(env.theme.platform).toBeDefined();
});
