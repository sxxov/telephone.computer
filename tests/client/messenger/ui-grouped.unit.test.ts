import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { COLOR_ROLES } from "../../../packages/client/messenger/src/ui/theme/colors";
import { TOKENS } from "../../../packages/client/messenger/src/ui/theme/tokens";
import {
  createElement,
  draw,
  env,
  everyNode,
  load,
  modifierOf,
  modifiersOf,
  nodes,
  styleOf,
  text,
  useThemeKind,
  type Node,
} from "./ui.support";

// Google's Settings look on Android (DR-08), which theme v2 makes every list's
// (§0 R-1): segments lighter than the page they sit on, so grey avatars and
// icon containers read on them. `FormScreen grouped` and `useBar().grouped`
// still paint the page themselves until UL-30 removes them; an ordinary form's
// page is the route's, the same colour. iOS draws its inset grouped lists the
// same way either way. The screens built on the kit's `FormScreen` (Settings
// with its profile, chat settings and its lists) leave the page to their route.

const FormScreen = await load("form/FormScreen.tsx", "FormScreen");
const KitFormScreen = await load("screens/FormScreen.tsx", "FormScreen");
const FormSection = await load("form/FormSection.tsx", "FormSection");
const FormRow = await load("form/FormRow.tsx", "FormRow");
const PlainRow = await load("components/PlainRow.tsx", "PlainRow");
const ListLookProvider = await load("theme/surface.tsx", "ListLookProvider");
const useBar = (await load(
  "shell/ShellStack.tsx",
  "useBar",
)) as unknown as () => Record<"standard" | "largeTitle" | "grouped", object>;

const noop = () => undefined;

/** A form of one section of two rows, grouped or not. */
function form(grouped: boolean) {
  return draw(FormScreen, {
    ...(grouped ? { grouped: true } : {}),
    children: createElement(FormSection, {
      title: "Chat apps",
      children: [
        createElement(FormRow, { key: "a", title: "WhatsApp" }),
        createElement(FormRow, { key: "b", title: "Link a chat app" }),
      ],
    }),
  });
}

/** The fills of the segments a form section drew. */
const segmentFills = (tree: unknown) =>
  nodes(tree, "Column")
    .filter((column: r<Node>) =>
      modifiersOf(column).some((modifier) => modifier.$type === "background"),
    )
    .map((column: r<Node>) => modifierOf(column, "background").color);

test("the grouped page and its segments are the ladder's page and raised surface, the same as every list's, on both platforms (§0 R-1)", () => {
  // Theme v1's grouped look is one ladder now: the page under white segments in light, the
  // darkest page under a lighter step in dark (ui-ladder holds the order).
  expect(TOKENS.backgroundGrouped).toBe(TOKENS.background);
  expect(TOKENS.cardGrouped).toBe(TOKENS.card);
  expect(TOKENS.background).toBe(COLOR_ROLES.surface.screen.base);
  expect(TOKENS.card).toBe(COLOR_ROLES.surface.screen.raised);
  for (const platform of ["ios", "android"] as const)
    expect(TOKENS.cardGrouped[platform].light).toBe("#FFFFFF");
});

test("a grouped form on Android paints the page under its segments; an ordinary form leaves the page to its route, and both draw raised segments", () => {
  useThemeKind("android");
  const { tokens } = env.theme;
  const grouped = form(true);
  const [list] = nodes(grouped, "LazyColumn");
  expect(modifierOf(list!, "background").color).toBe(tokens.backgroundGrouped);
  expect(segmentFills(grouped)).toEqual([
    tokens.cardGrouped,
    tokens.cardGrouped,
  ]);
  const plain = form(false);
  const [plainList] = nodes(plain, "LazyColumn");
  expect(
    modifiersOf(plainList!).some((modifier) => modifier.$type === "background"),
  ).toBe(false);
  expect(segmentFills(plain)).toEqual([tokens.card, tokens.card]);
});

test("on Android a form with nothing under it ends its last row above the navigation bar, and one over a bottom action leaves that room to the action", () => {
  useThemeKind("android");
  const bottomOf = (tree: unknown) =>
    (nodes(tree, "LazyColumn")[0]?.props.contentPadding as { bottom: number })
      .bottom;
  const alone = draw(FormScreen, { children: null });
  expect(bottomOf(alone)).toBe(24 + env.insets.bottom);
  const overAction = draw(FormScreen, { children: null, bottomInset: 120 });
  expect(bottomOf(overAction)).toBe(24);
});

test("on iOS a grouped form is the same SwiftUI form", () => {
  useThemeKind("ios");
  expect(nodes(form(true), "Form")).toHaveLength(1);
  expect(nodes(form(true), "LazyColumn")).toHaveLength(0);
  expect(JSON.stringify(nodes(form(true), "Form"))).toBe(
    JSON.stringify(nodes(form(false), "Form")),
  );
});

test("a plain row's segment takes the look of the page it sits on", () => {
  useThemeKind("android");
  const { tokens } = env.theme;
  const row = createElement(PlainRow, {
    title: "Clinic on Tuesday",
    segment: { index: 0, count: 1 },
    onPress: noop,
  });
  const fill = (tree: unknown) =>
    everyNode(tree).find(
      (node: r<Node>) => styleOf(node).marginHorizontal === 16,
    );
  expect(styleOf(fill(draw(() => row, {}))!).backgroundColor).toBe(tokens.card);
  const grouped = draw(
    () => createElement(ListLookProvider, { look: "grouped", children: row }),
    {},
  );
  expect(styleOf(fill(grouped)!).backgroundColor).toBe(tokens.cardGrouped);
});

test("a grouped route gives the Android page and its flat top app bar the grouped colour, and asks nothing of iOS", () => {
  useThemeKind("android");
  const page = env.theme.tokens.backgroundGrouped;
  expect(useBar().grouped).toEqual({
    contentStyle: { backgroundColor: page },
    headerStyle: { backgroundColor: page },
  });
  useThemeKind("ios");
  expect(useBar().grouped).toEqual({});
});

/** A source file of the app, read as text. */
const source = (path: string) =>
  readFileSync(
    fileURLToPath(
      new URL(`../../../packages/client/messenger/${path}`, import.meta.url),
    ),
    "utf8",
  );

test("Settings, chat settings and the lists opened from it take the look: their routes, and the kit's form on each screen", () => {
  const layout = source("app/_layout.tsx");
  // Settings is grouped; chat settings and the lists opened from it are native forms, `form`: grouped on
  // Android, and on iOS the transparent bar the form scrolls under (DR-09).
  const routeOf = (name: string) => {
    const start = layout.indexOf(`name="${name}"`);
    return layout.slice(start, layout.indexOf("/>", start));
  };
  expect(routeOf("settings/index")).toContain("...bar.grouped");
  expect(routeOf("chat-settings/[chatKey]")).toContain("...bar.form");
  for (const name of ["chat-gallery/[chatKey]", "chat-starred/[chatKey]"])
    expect(layout).toMatch(
      new RegExp(
        `name: "${name.replace(/[[\]]/gu, "\\$&")}",[^}]*form: true`,
        "u",
      ),
    );
  expect(layout).toContain("{headerScreens(bar.form)}");
  // Each screen is the kit's `FormScreen` from its public API: the page is the route's, so the screen asks for no grouped page of its own.
  for (const screen of [
    "src/features/account/screens/SettingsScreen.tsx",
    "src/features/chat-settings/screens/ChatSettingsScreen.tsx",
    "src/features/chat-settings/screens/StarredScreen.tsx",
    "src/features/chat-settings/screens/GalleryScreen.tsx",
  ]) {
    const code = source(screen);
    expect(code).toMatch(/\bFormScreen\b[^;]*from "\.\.\/\.\.\/\.\.\/ui"/u);
    expect(code).toContain("<FormScreen");
    expect(code).not.toContain("<FormScreen grouped");
  }
});

test("a form's profile is its first block and draws no card of its own: its groups' segments are the only raised surfaces, on Android and iOS", () => {
  const profile = {
    name: "Aisha Rahman",
    subtitle: "Signed in with Apple",
    seed: "user-1",
  };
  const page = (extra: r<Record<string, unknown>>) =>
    draw(KitFormScreen, {
      ...extra,
      children: createElement(FormSection, {
        title: "Chat apps",
        children: [
          createElement(FormRow, { key: "a", title: "WhatsApp" }),
          createElement(FormRow, { key: "b", title: "Link a chat app" }),
        ],
      }),
    });
  useThemeKind("android");
  const { tokens } = env.theme;
  const without = page({});
  const withProfile = page({ profile });
  expect(segmentFills(withProfile)).toEqual(segmentFills(without));
  expect(segmentFills(withProfile)).toEqual([tokens.card, tokens.card]);
  const words = text(withProfile);
  expect(words.indexOf("Aisha Rahman")).toBeLessThan(
    words.indexOf("Chat apps"),
  );
  expect(words).toContain("Signed in with Apple");
  useThemeKind("ios");
  const ios = page({ profile });
  const sections = nodes(ios, "Section");
  // The profile's section has no title; the groups follow it.
  expect(sections.map((section) => section.props.title)).toEqual([
    undefined,
    "Chat apps",
  ]);
  expect(text(sections[0])).toContain("Aisha Rahman");
  expect(text(sections[1])).not.toContain("Aisha Rahman");
});
