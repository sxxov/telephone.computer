import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { TOKENS } from "../../../packages/client/messenger/src/ui/theme/tokens";
import {
  createElement,
  draw,
  env,
  everyNode,
  load,
  loadSource,
  modifierOf,
  modifiersOf,
  nodes,
  styleOf,
  useThemeKind,
  type Node,
} from "./ui.support";

// Google's Settings look on Android (DR-08, the DR-01 answer to question 1):
// a list of settings sits on a surfaceContainer page with segments lighter
// than it, so grey avatars and icon containers read on them. A screen asks for
// it with `FormScreen grouped` and its route with `useBar().grouped`; every
// other list keeps the ordinary page and its surfaceContainer segments. iOS
// draws its inset grouped lists the same way either way.

const FormScreen = await load("form/FormScreen.tsx", "FormScreen");
const FormSection = await load("form/FormSection.tsx", "FormSection");
const FormRow = await load("form/FormRow.tsx", "FormRow");
const PlainRow = await load("components/PlainRow.tsx", "PlainRow");
const ListLookProvider = await load("theme/surface.tsx", "ListLookProvider");
const useBar = (await load(
  "shell/ShellStack.tsx",
  "useBar",
)) as unknown as () => Record<"standard" | "largeTitle" | "grouped", object>;
const ProfileHeader = await loadSource(
  "features/chat-settings/components/ProfileHeader.tsx",
  "ProfileHeader",
);

const noop = () => undefined;
const IMAGE = { uri: null, attempt: 0, onLoad: noop, onError: noop };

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

test("the grouped page and its segments are tokens: on Android surfaceContainer under white segments in light, the darkest surface under a lighter step in dark; iOS keeps its grouped colours", () => {
  expect(TOKENS.backgroundGrouped.android).toEqual({
    light: "#EEEEEE",
    dark: "#0A0A0A",
  });
  expect(TOKENS.cardGrouped.android).toEqual({
    light: "#FFFFFF",
    dark: "#1C1C1C",
  });
  // The segments are lighter than the page in both appearances, as Google's Settings draws them.
  expect(
    TOKENS.cardGrouped.android.light > TOKENS.backgroundGrouped.android.light,
  ).toBe(true);
  expect(
    TOKENS.cardGrouped.android.dark > TOKENS.backgroundGrouped.android.dark,
  ).toBe(true);
  // iOS: the same system colours as its grouped background and its cells.
  expect(TOKENS.backgroundGrouped.ios).toEqual(TOKENS.background.ios);
  expect(TOKENS.cardGrouped.ios).toEqual(TOKENS.card.ios);
});

test("a grouped form on Android draws the grouped page and lighter segments; an ordinary form keeps surfaceContainer segments on the route's page", () => {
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

test("Settings, chat settings and the lists opened from it take the look: their routes and their forms", () => {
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
  for (const screen of [
    "src/features/account/screens/SettingsScreen.tsx",
    "src/features/chat-settings/screens/ChatSettingsScreen.tsx",
    "src/features/chat-settings/screens/StarredScreen.tsx",
    "src/features/chat-settings/screens/GalleryScreen.tsx",
  ])
    expect(source(screen)).toContain("<FormScreen grouped>");
});

test("on Android a group chat's header avatar is the 4-sided cookie, cut out of the grouped page; a person stays a circle; iOS stays a circle", () => {
  const header = (group: boolean) =>
    draw(ProfileHeader, {
      title: "Project Falcon",
      network: "whatsapp",
      seed: "chat-1",
      image: IMAGE,
      memberCount: 4,
      group,
    });
  // The network badge draws its own art, so the shape is what a group adds.
  const paths = (group: boolean) => nodes(header(group), "Path").length;
  useThemeKind("android");
  expect(paths(true)).toBeGreaterThan(paths(false));
  useThemeKind("ios");
  expect(paths(true)).toBe(paths(false));
});

const HeaderActions = await loadSource(
  "features/chat-settings/components/HeaderActions.tsx",
  "HeaderActions",
);

test("chat settings' Android actions take the segments' fill, so their tonal buttons read on the grouped page", () => {
  useThemeKind("android");
  const actions = createElement(HeaderActions, {
    onSearch: noop,
    openApp: { appName: "WhatsApp", busy: false, onOpen: noop },
    status: null,
  });
  const containers = (tree: unknown) =>
    nodes(tree, "FilledTonalIconButton").map(
      (button: r<Node>) =>
        (button.props.colors as { containerColor: unknown }).containerColor,
    );
  const grouped = draw(
    () =>
      createElement(ListLookProvider, { look: "grouped", children: actions }),
    {},
  );
  expect(containers(grouped)).toEqual([
    env.theme.tokens.cardGrouped,
    env.theme.tokens.cardGrouped,
  ]);
});
