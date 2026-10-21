import { expect, test } from "bun:test";
import "./ui.support";
import { call, formRows, primary, said } from "./space-native.support";
import { feature } from "./chats.support";
import {
  createElement,
  draw,
  env,
  everyNode,
  load,
  logos,
  modifierOf,
  modifiersOf,
  nodes,
  pressable,
  styleOf,
  symbols,
  text,
  useThemeKind,
  type Node,
} from "./ui.support";
import { SHAPE_PATHS } from "../../../packages/client/messenger/src/ui/components/shapeArt";
import { planOffers } from "../../../packages/client/messenger/src/features/groups/plans";

// Material 3 Expressive on the Space screens of Android (DR-08 part C, ui.md
// 1.10): expressive shapes where M3 uses them, segmented list groups, radios,
// Google's Settings look on the pages that are grouped lists, and the plan
// page's terms beside its button. iOS keeps its own look, which the other
// Space tests pin.

const flow = "groups/components/flow";
const FormNavRow = await load("form/FormNavRow.tsx", "FormNavRow");
const FormChoiceRow = await load("form/FormChoiceRow.tsx", "FormChoiceRow");
const BottomAction = await load("components/BottomAction.tsx", "BottomAction");
const ToggleRow = await load("components/ToggleRow.tsx", "ToggleRow");
const SpaceIconPicker = await load(
  "identity/SpaceIconPicker.tsx",
  "SpaceIconPicker",
);
const SpaceIcon = await load("components/SpaceIcon.tsx", "SpaceIcon");
const WelcomeView = await feature(`${flow}/WelcomeView.tsx`, "WelcomeView");
const SubscriptionView = await feature(
  `${flow}/SubscriptionView.tsx`,
  "SubscriptionView",
);
const PlansView = await feature(`${flow}/PlansView.tsx`, "PlansView");
const InviteView = await feature(`${flow}/InviteView.tsx`, "InviteView");
const SpaceStatusView = await feature(
  "groups/components/space/SpaceStatusView.tsx",
  "SpaceStatusView",
);
const JoinLinkView = await feature(
  "groups/components/join/JoinLinkView.tsx",
  "JoinLinkView",
);

const noop = () => undefined;
const OFFERS = planOffers({
  personal: "$20.00",
  team: "$200.00",
  company: "$999.99",
});

/** The expressive shapes a tree draws, as their SVG paths, with their fills. */
const shapes = (tree: unknown) =>
  nodes(tree, "Path").map((node) => ({
    d: String(node.props.d),
    fill: node.props.fill,
  }));
const drawn = (tree: unknown) => shapes(tree).map((shape) => shape.d);

/** The fills of the Compose columns that carry one: a list's page and its segments. */
const fills = (tree: unknown) =>
  everyNode(tree)
    .filter((node: r<Node>) =>
      modifiersOf(node).some((modifier) => modifier.$type === "background"),
    )
    .map((node: r<Node>) => modifierOf(node, "background").color);

test("a form row that opens a page shows M3's trailing chevron on Android and the disclosure on iOS, and opens it", () => {
  const pressed: string[] = [];
  const props = {
    title: "Personal plan",
    subtitle: "1 of 1 seats used\nRenews Nov 3",
    tint: true,
    onPress: () => pressed.push("open"),
  };
  useThemeKind("android");
  const android = draw(FormNavRow, props);
  const [item] = nodes(android, "ListItem");
  expect(nodes(item, "ListItem.TrailingContent")).toHaveLength(1);
  expect(modifierOf(item!, "semantics").contentDescription).toBe(
    "Personal plan, 1 of 1 seats used\nRenews Nov 3",
  );
  (modifierOf(item!, "clickable").eventListener as () => void)();
  useThemeKind("ios");
  const ios = draw(FormNavRow, props);
  expect(formRows(ios)).toHaveLength(1);
  formRows(ios)[0]!.press!();
  expect(pressed).toEqual(["open", "open"]);
});

test("a choice row is M3's radio list item on Android, the chosen one on the container colour with its price at the end", () => {
  useThemeKind("android");
  const chosen: string[] = [];
  const row = (selected: boolean) =>
    draw(FormChoiceRow, {
      title: "Team",
      subtitle: "• 10 seats",
      value: "$200.00 / month",
      selected,
      accessibilityLabel: "Team plan",
      onPress: () => chosen.push("team"),
    });
  const on = nodes(row(true), "ListItem")[0]!;
  expect(nodes(on, "RadioButton")[0]?.props.selected).toBe(true);
  expect(on.props.colors).toMatchObject({
    containerColor: env.theme.tokens.container,
    // Text on that fill is the label colour (ui.md 1.9).
    supportingContentColor: env.theme.tokens.foreground,
  });
  expect(text(nodes(on, "ListItem.TrailingContent"))).toBe("$200.00 / month");
  expect(modifierOf(on, "selectable")).toMatchObject({ role: "radioButton" });
  const off = nodes(row(false), "ListItem")[0]!;
  expect(off.props.colors).toMatchObject({
    containerColor: "transparent",
    supportingContentColor: env.theme.tokens.mutedForeground,
  });
  (modifierOf(off, "selectable").eventListener as () => void)();
  expect(chosen).toEqual(["team"]);
});

test("the bottom action takes the page's colour and puts a terms line above its button on Android; iOS draws neither", () => {
  useThemeKind("android");
  const terms = createElement("View", { testID: "terms" });
  const tree = draw(BottomAction, {
    primary: { label: "Subscribe", onPress: noop },
    page: "backgroundGrouped",
    terms,
  });
  const order = everyNode(tree);
  const termsAt = order.findIndex((node) => node.props.testID === "terms");
  const buttonAt = order.findIndex((node) => node.type === "ComposeButton");
  expect(termsAt).toBeGreaterThanOrEqual(0);
  expect(termsAt).toBeLessThan(buttonAt);
  expect(styleOf(order[0]!).backgroundColor).toBe(
    env.theme.tokens.backgroundGrouped,
  );
  // Without a page the area keeps the plain background, as before.
  const plain = draw(BottomAction, {
    primary: { label: "Go", onPress: noop },
  });
  expect(styleOf(everyNode(plain)[0]!).backgroundColor).toBe(
    env.theme.tokens.background,
  );
  useThemeKind("ios");
  const ios = draw(BottomAction, {
    primary: { label: "Subscribe", onPress: noop },
    terms,
  });
  expect(everyNode(ios).some((node) => node.props.testID === "terms")).toBe(
    false,
  );
});

test("a switch row with supporting text is M3's two-line item on Android; without it the row is as it was", () => {
  useThemeKind("android");
  const two = draw(ToggleRow, {
    label: "Select all chats",
    subtitle: "Includes chats you link later",
    value: false,
    onValueChange: noop,
  });
  expect(styleOf(everyNode(two)[0]!).minHeight).toBe(72);
  expect(nodes(two, "ComposeText").map((node) => text(node))).toEqual([
    "Select all chats",
    "Includes chats you link later",
  ]);
  // The supporting style's Compose form (nativeFont).
  expect(nodes(two, "ComposeText")[1]?.props.style).toEqual({
    typography: "bodyMedium",
    fontWeight: "400",
  });
  const one = draw(ToggleRow, {
    label: "Select all chats",
    value: false,
    onValueChange: noop,
  });
  expect(styleOf(everyNode(one)[0]!).minHeight).toBe(env.theme.size.row);
  expect(nodes(one, "Column")).toHaveLength(0);
});

test("a Space's icon and its picker take the 9-sided cookie on Android and stay circles on iOS", () => {
  const picker = {
    name: "Family",
    glyphs: [{ key: "heart", icon: "heart", label: "Heart" }],
    colors: [{ key: "teal", tone: 1, label: "Teal" }],
    value: null,
    onChange: noop,
  };
  useThemeKind("android");
  // The camera with its (+) waits in the Space's own shape, and the chosen icon takes it too.
  expect(drawn(draw(SpaceIconPicker, picker))).toContain(
    SHAPE_PATHS.cookie9Sided,
  );
  expect(
    drawn(
      draw(SpaceIconPicker, {
        ...picker,
        value: { glyph: "heart", color: "teal" },
      }),
    ),
  ).toContain(SHAPE_PATHS.cookie9Sided);
  useThemeKind("ios");
  expect(drawn(draw(SpaceIconPicker, picker))).not.toContain(
    SHAPE_PATHS.cookie9Sided,
  );
});

test("the New Space welcome's benefits are hero glyphs in the hero shape on both platforms (R3-40), beside the apps' logos", () => {
  for (const kind of ["android", "ios"] as const) {
    useThemeKind(kind);
    const tree = draw(WelcomeView, { onClose: noop, onContinue: noop });
    expect(
      drawn(tree).filter((d) => d === SHAPE_PATHS.cookie12Sided).length,
    ).toBeGreaterThanOrEqual(3);
    expect(logos(tree)).toEqual(
      expect.arrayContaining(["whatsapp", "instagram", "facebook_messenger"]),
    );
    // The benefits are body text, none of it bold (d091180e).
    expect(
      nodes(tree, "Text")
        .filter((node) => text(node).startsWith("Share memories"))
        .map((node) => styleOf(node).fontWeight),
    ).toEqual(["400"]);
  }
  useThemeKind("ios");
});

function subscriptionView(extra: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const props = {
    name: "Family",
    icon: null,
    summary: "3 chats · 2 invited",
    plan: OFFERS[1],
    seats: null,
    onNotNow: noop,
    onPlans: () => calls.push("plans"),
    onSubscribe: () => calls.push("subscribe"),
    subscribing: false,
    stuck: null,
    canSubscribe: true,
    status: "",
    onRestore: noop,
    note: "",
    renewal: `$200.00 a month. ${RENEWAL}; cancel anytime in Google Play.`,
    legal: null,
    onLegal: (page: string) => calls.push(`legal ${page}`),
    ...extra,
  };
  return { calls, tree: draw(SubscriptionView, props) };
}

const RENEWAL = "It renews every month until you cancel";

/** Where the first element that says `words` (as its text or its label) sits in the tree's document order. */
function placeOf(order: readonly Node[], words: string): number {
  const at = order.findIndex(
    (node) =>
      node.props.accessibilityLabel === words ||
      [node.props.children]
        .flat()
        .some((child) => typeof child === "string" && child.includes(words)),
  );
  expect(at).toBeGreaterThanOrEqual(0);
  return at;
}

/** The plan cards that are a choice, as a screen reader reaches them: each a radio. */
const radios = (tree: unknown) =>
  nodes(tree, "Pressable").filter(
    (node) => node.props.accessibilityRole === "radio",
  );

test("Your Space on Android has iOS's structure (§0 R-12): a plain page, the plan's icon at the row size on a card with no hero cookie, the terms in the page, the Space at its end, and only Subscribe in the action area", () => {
  useThemeKind("android");
  const { calls, tree } = subscriptionView();
  // No native list and no expressive hero shape: the page is the kit's plain flow page.
  expect(nodes(tree, "LazyColumn")).toHaveLength(0);
  expect(drawn(tree)).not.toContain(SHAPE_PATHS.cookie12Sided);
  // The plan's icon once, and a check a feature.
  expect(symbols(tree, "people")).toHaveLength(1);
  expect(symbols(tree, "check")).toHaveLength(OFFERS[1]!.features.length);
  // In document order: the card, See all plans, the renewal terms, the Space, the legal links, then the button.
  const order = everyNode(tree);
  const places = [
    placeOf(order, "Team, $200.00 / month"),
    order.findIndex(
      (node) =>
        node.type === "ButtonView" && node.props.label === "See all plans",
    ),
    placeOf(order, RENEWAL),
    placeOf(order, "3 chats · 2 invited"),
    placeOf(order, "Terms of Service"),
    order.findIndex((node) => node.type === "ComposeButton"),
  ];
  expect([...places].sort((a, b) => a - b)).toEqual(places);
  expect(places[1]).toBeGreaterThan(0);
  const [action] = nodes(tree, "ComposeButton");
  expect(text(action)).not.toContain(RENEWAL);
  call(pressable(tree, "See all plans"));
  expect(calls).toEqual(["plans"]);
  expect(primary(tree).props.accessibilityLabel).toBe(
    "Subscribe for $200.00/month",
  );
});

test("All Plans on Android: every plan a card with its icon and a radio, the chosen one ringed, on the same plain page as iOS", () => {
  for (const kind of ["android", "ios"] as const) {
    useThemeKind(kind);
    const chosen: string[] = [];
    const tree = draw(PlansView, {
      plans: OFFERS,
      plan: "personal",
      onPlan: (plan: string) => chosen.push(plan),
      onChoose: noop,
      onRestore: noop,
      note: "",
      status: "",
      legal: null,
      onLegal: noop,
      onContact: noop,
    });
    expect(nodes(tree, "LazyColumn")).toHaveLength(0);
    expect(nodes(tree, "ListItem")).toHaveLength(0);
    const cards = radios(tree);
    expect(cards.map((card) => card.props.accessibilityLabel)).toEqual([
      "Personal, $20.00 / month",
      "Team, $200.00 / month",
      "Company, $999.99 / month",
    ]);
    expect(
      cards.map(
        (card) =>
          (card.props.accessibilityState as { checked?: boolean }).checked,
      ),
    ).toEqual([true, false, false]);
    // The chosen card's ring is the accent behind it; the others have none.
    expect(
      cards.map((card) => styleOf(nodes(card, "View")[0]!).backgroundColor),
    ).toEqual([env.theme.color.accent.fill, "transparent", "transparent"]);
    for (const icon of ["person", "people", "work"] as const)
      expect(symbols(tree, icon)).toHaveLength(1);
    call(cards[2]!);
    expect(chosen).toEqual(["company"]);
  }
});

test("an unpriced plan says so on its card's price line, and no price is made up", () => {
  useThemeKind("android");
  const tree = draw(PlansView, {
    plans: planOffers({}),
    plan: "team",
    onPlan: noop,
    onChoose: noop,
    onRestore: noop,
    note: "",
    status: "",
    legal: null,
    onLegal: noop,
    onContact: noop,
  });
  expect(radios(tree).map((card) => card.props.accessibilityLabel)).toEqual([
    "Personal, Price shown by the store",
    "Team, Price shown by the store",
    "Company, Price shown by the store",
  ]);
  expect(text(tree)).not.toMatch(/\$|•/u);
});

test("the invite page has one structure on both platforms (§0 R-12): the field joined to its addresses with no gap (R3-53), then the share link as a row of the kit's sizes (R3-52)", () => {
  for (const kind of ["ios", "android"] as const) {
    useThemeKind(kind);
    const tree = draw(InviteView, {
      addresses: [
        { key: "a", email: "ada@example.com", removing: false },
        { key: "b", email: "bo@example.com", removing: false },
      ],
      onAdd: () => true,
      onRemove: noop,
      emailError: undefined,
      onShareLink: noop,
      onSkip: noop,
      onContinue: noop,
    });
    // The field and both addresses are in one group: iOS's one section, Android's one segment.
    const fieldType = kind === "ios" ? "SwiftTextField" : "OutlinedTextField";
    const field = nodes(tree, fieldType)[0]!;
    const groups = nodes(tree, kind === "ios" ? "Section" : "Column").filter(
      (group) => nodes(group, fieldType).includes(field),
    );
    const group = groups[groups.length - 1]!;
    expect(text(group)).toContain("ada@example.com");
    expect(text(group)).toContain("bo@example.com");
    expect(text(group)).not.toContain("Share invite link");
    // The share link is a row of its own group, after the addresses' (its glyph the row's own icon).
    expect(formRows(tree).map((row) => row.label)).toContain(
      "Share invite link",
    );
    expect(said(tree)).toContain("Invites go out when your Space is made.");
  }
});

test("the Space's plan row leads its page and opens the plans for the owner (its chevron is the kit row's)", () => {
  useThemeKind("android");
  const opened: string[] = [];
  const tree = draw(SpaceStatusView, {
    plan: {
      title: "Team plan",
      subtitle: "3 of 10 seats used\nRenews Nov 3",
      icon: "people",
    },
    onPlan: () => opened.push("plan"),
    progress: null,
    onMemories: noop,
    resubscribe: null,
  });
  const [first] = formRows(tree);
  expect(first?.label).toBe(
    "Team plan. 3 of 10 seats used. Renews Nov 3. Manage plan",
  );
  first!.press!();
  expect(opened).toEqual(["plan"]);
});

test("the join page has one structure on both platforms (§0 R-12): the kit's empty state, waiting while it joins, then the answer's hero glyph over its words with one action", () => {
  for (const kind of ["ios", "android"] as const) {
    useThemeKind(kind);
    const props = { onRetry: noop, onChats: noop, onClose: noop };
    const joining = draw(JoinLinkView, { ...props, state: "joining" });
    expect(text(joining)).toContain("Joining the Space…");
    expect(nodes(joining, "Pressable")).toHaveLength(0);
    const invalid = draw(JoinLinkView, { ...props, state: "invalid" });
    expect(symbols(invalid, "link")).toHaveLength(1);
    expect(text(invalid)).toContain("This link no longer works");
    expect(
      nodes(invalid, "Pressable").map((node) => node.props.accessibilityLabel),
    ).toEqual(["Go to Chats"]);
  }
});
