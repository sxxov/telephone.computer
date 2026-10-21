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

// One layout for the first run's pages: each is the kit's FlowPage (UL-24), so
// the words start the same distance under the bar on a plain page and on a
// form page (the kit's rule, pinned in ui-kit-templates and ui-kit-flow),
// notes are footnotes left aligned like the page's words, and nothing is
// centred. These pin what the pages give the template, not its look.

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

test("First Space is left aligned like the other pages: its words, its picture, then the note as a footnote, with the same words on both platforms", () => {
  for (const kind of ["ios", "android"] as const) {
    useThemeKind(kind);
    env.system.os = kind;
    const tree = draw(FirstSpaceScreen, {});
    const words = nodes(tree, "Text").map((node: r<Node>) => text(node));
    // Android draws the title first, as the large title in content; iOS's is the system bar's.
    expect(words[kind === "android" ? 1 : 0]).toBe(
      "A Space shares memories from chats you choose with family or teammates.",
    );
    const note = nodes(tree, "Text").find((node) =>
      text(node).startsWith("Not ready?"),
    )!;
    // Both platforms put the add as the last Space pill (§0 R-7), so the note says the same.
    expect(text(note)).toBe(
      "Not ready? Add a Space any time with the Plus icon after your Space pills.",
    );
    expect(styleOf(note).textAlign).toBeUndefined();
    expect(styleOf(note).fontSize).toBe(
      env.theme.textStyle.caption.rn.fontSize,
    );
    // Nothing on the page is centred text.
    expect(
      nodes(tree, "Text").filter(
        (node) => styleOf(node).textAlign === "center",
      ),
    ).toEqual([]);
  }
  env.system.os = "ios";
});

test("on Android every first-run page starts with its title as the large title in content, a header, then its words", () => {
  useThemeKind("android");
  env.system.os = "android";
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
  for (const [tree, title, words] of [
    [howItWorks, "One Inbox", "WhatsApp, Instagram and Messenger"],
    [firstSpace, "First Space", "A Space shares memories"],
    [allSet, "You're All Set", "Your chats are in one place"],
  ] as const) {
    const [first, second] = nodes(tree, "Text");
    expect(text(first)).toBe(title);
    expect(first?.props.accessibilityRole).toBe("header");
    expect(styleOf(first!).fontSize).toBe(
      env.theme.textStyle.screenTitle.rn.fontSize,
    );
    expect(text(second)).toContain(words);
  }
  // The pager's picture draws the apps' own logos, not the generic glyphs.
  expect(symbols(howItWorks, "whatsapp")).toHaveLength(0);
  env.system.os = "ios";
});
