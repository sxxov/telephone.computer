import { expect, test } from "bun:test";
import "./ui.support";
import {
  draw,
  env,
  loadSource,
  nodes,
  styleOf,
  symbols,
  text,
  useThemeKind,
  type Node,
} from "./ui.support";

// One layout for the first run's pages (DR-03, from the owner's review, folded
// into the kit's FirstRunPage by DR-08): the words start the same distance
// under the bar on a plain page and on a form page, notes are left aligned
// like the page's words (on Android at a group footer's size, on iOS the
// callout size), and First Space is no longer centred.

const FirstSpaceScreen = await loadSource(
  "features/auth/screens/FirstSpaceScreen.tsx",
  "FirstSpaceScreen",
);
const HowItWorksPage = await loadSource(
  "features/auth/components/HowItWorksPage.tsx",
  "HowItWorksPage",
);
const AllSetPage = await loadSource(
  "features/auth/components/AllSetPage.tsx",
  "AllSetPage",
);

const noop = () => undefined;

/** How far under the bar a plain page's content starts: the scroll view's padding and the content's margin. */
function plainTop(tree: unknown): number {
  const [scroll] = nodes(tree, "ScrollView");
  const padding = (
    scroll?.props.contentContainerStyle as { paddingTop: number }
  ).paddingTop;
  const content = nodes(scroll, "View").find(
    (node) => styleOf(node).marginTop !== undefined,
  )!;
  return padding + (styleOf(content).marginTop as number);
}

/** How far under the bar a form page's intro starts on Android: the list's padding and the intro's own. */
function formTop(tree: unknown): number {
  const [list] = nodes(tree, "LazyColumn");
  const padding = (list?.props.contentPadding as { top: number }).top;
  const intro = nodes(list, "View").find(
    (node) => styleOf(node).paddingTop !== undefined,
  )!;
  return padding + (styleOf(intro).paddingTop as number);
}

test("First Space is left aligned like the other pages: its words, its picture, then the note at a footer's size on Android and the callout size on iOS, with room between", () => {
  for (const kind of ["ios", "android"] as const) {
    useThemeKind(kind);
    const tree = draw(FirstSpaceScreen, {});
    const words = nodes(tree, "Text").map((node: r<Node>) => text(node));
    // Android draws the title first, as the large top app bar's title; iOS's is the system bar's.
    expect(words[kind === "android" ? 1 : 0]).toBe(
      "A Space shares memories from chats you choose with family or teammates.",
    );
    const note = nodes(tree, "Text").find((node) =>
      text(node).startsWith("Not ready?"),
    )!;
    expect(styleOf(note).textAlign).toBeUndefined();
    expect(styleOf(note).fontSize).toBe(
      env.theme.type[kind === "android" ? "caption" : "callout"].fontSize,
    );
    const block = nodes(tree, "View").find(
      (node) =>
        styleOf(node).marginTop === 24 && nodes(node, "Text").includes(note),
    );
    expect(block).toBeDefined();
    // Nothing on the page is centred text.
    expect(
      nodes(tree, "Text").filter(
        (node) => styleOf(node).textAlign === "center",
      ),
    ).toEqual([]);
  }
});

test("on Android every first-run page, plain or form, starts with its title as M3's large title 24 dp under the bar, the words 8 dp under it", () => {
  useThemeKind("android");
  const howItWorks = draw(HowItWorksPage, {
    page: 0,
    onPage: noop,
    onDone: noop,
  });
  const firstSpace = draw(FirstSpaceScreen, {});
  const allSet = draw(AllSetPage, {
    apps: 1,
    chats: 3,
    memories: null,
    onOpen: noop,
  });
  expect(plainTop(howItWorks)).toBe(24);
  expect(plainTop(firstSpace)).toBe(24);
  expect(formTop(allSet)).toBe(24);
  for (const [tree, title] of [
    [howItWorks, "One Inbox"],
    [firstSpace, "First Space"],
    [allSet, "You're All Set"],
  ] as const) {
    const [first, second] = nodes(tree, "Text");
    expect(text(first)).toBe(title);
    expect(first?.props.accessibilityRole).toBe("header");
    expect(styleOf(first!).fontSize).toBe(env.theme.type.largeTitle.fontSize);
    const words = nodes(tree, "View").find(
      (node) =>
        styleOf(node).marginTop === 8 &&
        second !== undefined &&
        nodes(node, "Text").includes(second),
    );
    expect(words).toBeDefined();
  }
  // The pager's picture draws the apps' own logos, not the generic glyphs.
  expect(symbols(howItWorks, "whatsapp")).toHaveLength(0);
});
