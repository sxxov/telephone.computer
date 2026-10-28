import { expect, test } from "bun:test";
import "./ui.support";
import { barButton, call } from "./space-native.support";
import { chatWith, feature, rowsOf } from "./chats.support";
import {
  chatSections,
  chooserChats,
} from "../../../packages/client/messenger/src/features/groups/chooser";
import {
  draw,
  env,
  everyNode,
  logos,
  nodes,
  pressable,
  symbols,
  text,
  useThemeKind,
  type Node,
  type ThemeKind,
} from "./ui.support";
import { words } from "./ui-kit.support";

// The new Space flow's first steps on the kit (ui.md 3.9, UL-25): the flow's
// stack, the welcome, the picture and Choose Chats, on each platform. The
// views are render-only; the screens' hooks feed them. These pin structure
// and behaviour, not looks.

const flow = "groups/components/flow";
const WelcomeView = await feature(`${flow}/WelcomeView.tsx`, "WelcomeView");
const SpaceIllustration = await feature(
  `${flow}/SpaceIllustration.tsx`,
  "SpaceIllustration",
);
const ChooseChatsView = await feature(
  `${flow}/ChooseChatsView.tsx`,
  "ChooseChatsView",
);
// The flow's layout route, loaded as the router would (a route file of `app/`).
const LAYOUT = new URL(
  "../../../packages/client/messenger/app/groups/new/_layout.tsx",
  import.meta.url,
).href;
const Layout = (
  (await import(LAYOUT)) as { default: Parameters<typeof draw>[0] }
).default;

const noop = () => undefined;
const KINDS: ThemeKind[] = ["ios", "android"];

function onPlatform(kind: ThemeKind) {
  useThemeKind(kind);
  env.system.os = kind.startsWith("android") ? "android" : "ios";
}

/** Every label a screen reader is given, in document order. */
const labels = (tree: unknown) =>
  everyNode(tree)
    .map((node: r<Node>) => node.props.accessibilityLabel)
    .filter((label: unknown): label is string => typeof label === "string");

test("the flow's stack declares each step with its title once, the gift as Your Gift with no way back to the steps behind it", () => {
  onPlatform("ios");
  const screens = nodes(draw(Layout, {}), "Stack.Screen");
  expect(screens.map((screen) => screen.props.name)).toEqual([
    "index",
    "chats",
    "details",
    "invite",
    "plan",
    "plans",
    "gift",
  ]);
  const options = screens.map(
    (screen) => screen.props.options as Record<string, unknown>,
  );
  expect(options.map((option) => option.title)).toEqual([
    "Create a Space",
    "Choose Chats",
    "Space Details",
    "Invite people",
    "Your Space",
    "All Plans",
    "Your Gift",
  ]);
  // Back is the system's on every step; only the gift, after the Space is made, has none.
  for (const option of options.slice(0, -1)) {
    expect(option.headerBackVisible).toBeUndefined();
    expect(option.gestureEnabled).toBeUndefined();
  }
  expect(options.at(-1)).toMatchObject({
    headerBackVisible: false,
    gestureEnabled: false,
  });
  const [stack] = nodes(draw(Layout, {}), "Stack");
  expect(stack?.props.screenOptions).toMatchObject({
    headerBackButtonMenuEnabled: true,
    headerBackButtonDisplayMode: "minimal",
  });
});

test("the steps go on by pushing the next route of the nested stack, and Close leaves for Chats", async () => {
  const useFlowNavigation = (await feature(
    "groups/hooks/useFlowNavigation.ts",
    "useFlowNavigation",
  )) as unknown as (step: string) => { next: () => void; leave: () => void };
  const navigate = (step: string) => {
    const hold: { nav?: { next: () => void; leave: () => void } } = {};
    draw(() => {
      hold.nav = useFlowNavigation(step);
      return null;
    }, {});
    return hold.nav!;
  };
  env.native.routes.length = 0;
  for (const step of ["welcome", "chats", "details", "invite"])
    navigate(step).next();
  // The last step has nowhere further to go.
  navigate("plan").next();
  expect(env.native.routes).toEqual([
    "push /groups/new/chats",
    "push /groups/new/details",
    "push /groups/new/invite",
    "push /groups/new/plan",
  ]);
  // Leaving dismisses the whole flow to Chats, wherever it was opened from.
  env.native.routes.length = 0;
  navigate("welcome").leave();
  expect(env.native.routes).toEqual(["dismissTo /chats"]);
});

const BENEFITS = [
  "Share memories with family or teammates",
  "Better reply suggestions from what your Space knows",
  "Only memories are kept, never your messages",
];

test("the welcome is a flow page: the title, the picture, the three benefits with their glyphs, Close in the bar and Continue", () => {
  for (const kind of KINDS) {
    onPlatform(kind);
    const pressed: string[] = [];
    const tree = draw(WelcomeView, {
      onClose: () => pressed.push("close"),
      onContinue: () => pressed.push("continue"),
    });
    // A point's last two words are tied with a no-break space (AD1-10): the person reads a plain space.
    const all = text(tree).replaceAll("\u00A0", " ");
    // iOS's large title is the bar's; Android draws it in content.
    if (kind === "android") expect(all).toContain("Create a Space");
    for (const line of BENEFITS) expect(all).toContain(line);
    // In the list's order, under the picture.
    expect(all.indexOf(BENEFITS[0]!)).toBeLessThan(all.indexOf(BENEFITS[2]!));
    for (const glyph of ["people", "memory", "lock"] as const)
      expect(symbols(tree, glyph).length).toBeGreaterThanOrEqual(1);
    expect(all).not.toMatch(/workspace/iu);
    if (kind === "ios") {
      call(barButton(tree, "Close"));
      expect(pressed).toEqual(["close"]);
    }
    call(pressable(tree, "Continue"));
    expect(pressed.at(-1)).toBe("continue");
  }
  onPlatform("ios");
});

test("the picture is drawn from the kit's illustration parts, with the three chat apps' own logos, and a screen reader skips it", () => {
  for (const kind of KINDS) {
    onPlatform(kind);
    expect(logos(draw(SpaceIllustration, {}))).toEqual([
      "whatsapp",
      "instagram",
      "facebook_messenger",
    ]);
    const welcome = draw(WelcomeView, { onClose: noop, onContinue: noop });
    // The picture's frame sits in a block hidden from screen readers.
    const hidden = everyNode(welcome).filter(
      (node: r<Node>) => node.props.accessibilityElementsHidden === true,
    );
    expect(hidden.some((node) => logos(node).length === 3)).toBe(true);
  }
  onPlatform("ios");
});

const ROWS = rowsOf([
  chatWith(1, 50, { title: "Mum" }),
  chatWith(2, 40, { title: "Tan family" }),
  chatWith(3, 30, { title: "Badminton Sat" }),
]);
const CHATS = chooserChats(chatSections(ROWS, ""));

function chooseView(extra: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const props = {
    chats: CHATS,
    picked: [],
    pickedChats: [],
    onPick: (next: readonly string[]) => calls.push(`pick ${next.join(",")}`),
    all: false,
    onAll: () => calls.push("all"),
    query: "",
    onSearch: (query: string) => calls.push(`search ${query}`),
    read: "done",
    onRetry: () => calls.push("retry"),
    canContinue: false,
    onContinue: () => calls.push("continue"),
    ...extra,
  };
  return { calls, tree: draw(ChooseChatsView, props) };
}

/** The picker's list: its entries as data (letters and chats). */
function listOf(tree: unknown): { kind: string; key: string }[] {
  const [list] = nodes(tree, "FlashList").filter(
    (node: r<Node>) => node.props.horizontal !== true,
  );
  return (list?.props.data ?? []) as { kind: string; key: string }[];
}

/** What the list draws around its rows: Select All above them, and what it is doing in their place or after them. */
function listEnds(tree: unknown): string {
  const [list] = nodes(tree, "FlashList").filter(
    (node: r<Node>) => node.props.horizontal !== true,
  );
  const props = list?.props ?? {};
  const rows = (props.data ?? []) as unknown[];
  const parts = [
    props.ListHeaderComponent,
    rows.length === 0 ? props.ListEmptyComponent : props.ListFooterComponent,
  ];
  return parts
    .map((part: unknown) =>
      part === null || part === undefined
        ? ""
        : `${text(draw(() => part as never, {}))} ${words(draw(() => part as never, {}))}`,
    )
    .join(" ");
}

test("Choose Chats draws each chat as Chats does: its photo from the picker's reader and its shape from its kind (AD5-7)", () => {
  onPlatform("ios");
  const [mum, , badminton] = ROWS;
  const [group] = chooserChats(
    chatSections(
      rowsOf([chatWith(9, 10, { title: "Family", kind: "group" })]),
      "",
    ),
  );
  expect(group?.kind).toBe("group");
  expect(CHATS.map((chat) => chat.kind)).toEqual([
    "person",
    "person",
    "person",
  ]);
  const photos = new Map([[mum!.chatKey, "file:///mum.jpg"]]);
  const { tree } = chooseView({
    usePhoto: (key: string) =>
      photos.has(key) ? { photo: photos.get(key) } : {},
  });
  const [list] = nodes(tree, "FlashList").filter(
    (node: r<Node>) => node.props.horizontal !== true,
  );
  const drawn = (key: string) => {
    const entry = (list!.props.data as { key: string }[]).find(
      (one) => one.key === key,
    );
    const render = list!.props.renderItem as (info: unknown) => unknown;
    return nodes(
      draw(() => render({ item: entry }) as never, {}),
      "Image",
    ).map((image) => image.props.source);
  };
  expect(drawn(mum!.chatKey)).toEqual([{ uri: "file:///mum.jpg" }]);
  expect(drawn(badminton!.chatKey)).toEqual([]);
});

test("Choose Chats: step 1 of 4 pinned, one callout that stays once something is picked (R3-41, AD0-85, AD4-16), the kit's search (R3-44), Select All, the chats under their letters with the letter control, and Continue that waits", () => {
  for (const kind of KINDS) {
    onPlatform(kind);
    const none = chooseView();
    const all = text(none.tree);
    expect(labels(none.tree)).toContain("Step 1 of 4");
    // One explanation, not a validation message above a second paragraph (AD0-85): the callout says what picking means.
    expect(all).toContain("Your Space makes its memories");
    expect(all).not.toContain("No chats selected yet");
    expect(all).not.toContain("Pick at least one to continue.");
    expect(all.split("Your Space makes its memories")).toHaveLength(2);
    // The order of the picker (§0 R-6): the callout in the strip's place, then the search.
    const search = everyNode(none.tree).findIndex(
      (node: r<Node>) => node.props.placeholder === "Search chats",
    );
    expect(search).toBeGreaterThan(
      everyNode(none.tree).findIndex((node: r<Node>) =>
        text(node).startsWith("Your Space makes its memories"),
      ),
    );
    // One search look: the kit's field, never a bar of the screen's own.
    expect(nodes(none.tree, "Stack.SearchBar")).toHaveLength(0);
    // The list: Select All above, then each letter and its chats in name order.
    expect(listOf(none.tree).map((entry) => entry.key)).toEqual([
      "group:B",
      ROWS[2]!.chatKey,
      "group:M",
      ROWS[0]!.chatKey,
      "group:T",
      ROWS[1]!.chatKey,
    ]);
    // The letter control: iOS's A–Z index, Android's fast scroller (AD0-102).
    expect(labels(none.tree)).toContain("Jump to letter");
    expect(pressable(none.tree, "Continue").props.accessibilityState).toEqual(
      expect.objectContaining({ disabled: true }),
    );
    // Picks: the strip has them (each removable), the callout stays under it as the same component, and Continue goes on.
    const mum = CHATS.find((chat) => chat.name === "Mum")!;
    const some = chooseView({
      picked: [mum.key],
      pickedChats: [mum],
      canContinue: true,
    });
    expect(text(some.tree)).not.toContain("Pick at least one to continue.");
    expect(text(some.tree).split("Your Space makes its memories")).toHaveLength(
      2,
    );
    call(pressable(some.tree, "Remove Mum"));
    expect(some.calls).toEqual(["pick "]);
    call(pressable(some.tree, "Continue"));
    expect(some.calls.at(-1)).toBe("continue");
    // Select All is its own choice, which says it includes chats linked later.
    expect(listEnds(none.tree)).toContain("Select all chats");
    expect(listEnds(none.tree)).toContain("Includes chats you link later");
    const everything = chooseView({ all: true, canContinue: true });
    expect(text(everything.tree)).not.toContain(
      "Pick at least one to continue.",
    );
  }
  onPlatform("ios");
});

test("while the chats are read the list says so, a failed read offers to try again, and an empty list says why", () => {
  onPlatform("ios");
  expect(listEnds(chooseView({ read: "reading" }).tree)).toContain(
    "Reading more chats…",
  );
  expect(listEnds(chooseView({ read: "reading", chats: [] }).tree)).toContain(
    "Reading your chats…",
  );
  expect(listEnds(chooseView({ chats: [] }).tree)).toContain(
    "No chats on this phone yet.",
  );
  expect(listEnds(chooseView({ chats: [], query: "zebra" }).tree)).toContain(
    "No chats match your search.",
  );
  const failed = listEnds(chooseView({ read: "failed" }).tree);
  expect(failed).toContain("Could not read all chats.");
  expect(failed).toContain("Try again");
});
