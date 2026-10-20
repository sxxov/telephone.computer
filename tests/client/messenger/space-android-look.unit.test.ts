import { expect, test } from "bun:test";
import "./ui.support";
import { formRows, primary, rowOf, said } from "./space-native.support";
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
  styleOf,
  symbols,
  text,
  useThemeKind,
  type Node,
} from "./ui.support";
import { SHAPE_PATHS } from "../../../packages/client/messenger/src/ui/components/shapeArt";
import { rowSegments } from "../../../packages/client/messenger/src/features/groups/chooser";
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
const IconPicker = await load("components/IconPicker.tsx", "IconPicker");
const SpaceIcon = await load("components/SpaceIcon.tsx", "SpaceIcon");
const WelcomeView = await feature(`${flow}/WelcomeView.tsx`, "WelcomeView");
const SelectAllRow = await feature(`${flow}/ChooserParts.tsx`, "SelectAllRow");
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
    shape: { role: "space" },
  };
  useThemeKind("android");
  expect(shapes(draw(IconPicker, picker))).toEqual([
    { d: SHAPE_PATHS.cookie9Sided, fill: env.theme.tokens.muted },
  ]);
  expect(
    drawn(
      draw(IconPicker, { ...picker, value: { glyph: "heart", color: "teal" } }),
    ),
  ).toContain(SHAPE_PATHS.cookie9Sided);
  expect(
    drawn(
      draw(SpaceIcon, {
        look: null,
        name: "Family",
        size: 40,
        shape: { role: "space" },
      }),
    ),
  ).toEqual([SHAPE_PATHS.cookie9Sided]);
  // Without a shape the icon is the circle it always was.
  expect(drawn(draw(IconPicker, { ...picker, shape: undefined }))).toEqual([]);
  useThemeKind("ios");
  expect(drawn(draw(IconPicker, picker))).toEqual([]);
});

test("the chooser's chats are numbered within their letter's group, for Android's segments", () => {
  const row = (key: string) => ({ kind: "row", key, row: {} });
  const letter = (name: string) => ({
    kind: "letter",
    key: `letter:${name}`,
    letter: name,
  });
  expect(
    rowSegments([
      letter("A"),
      row("a1"),
      row("a2"),
      row("a3"),
      letter("B"),
      row("b1"),
    ] as never),
  ).toEqual([
    null,
    { index: 0, count: 3 },
    { index: 1, count: 3 },
    { index: 2, count: 3 },
    null,
    { index: 0, count: 1 },
  ]);
  expect(rowSegments([])).toEqual([]);
});

test("the New Space welcome puts its benefits in M3's hero shape and its picture's sparkle in the sunny shape, with the apps' logos", () => {
  useThemeKind("android");
  const tree = draw(WelcomeView, { onClose: noop, onContinue: noop });
  const paths = drawn(tree);
  expect(paths.filter((d) => d === SHAPE_PATHS.cookie12Sided)).toHaveLength(3);
  expect(paths.filter((d) => d === SHAPE_PATHS.sunny)).toHaveLength(1);
  expect(logos(tree)).toEqual(
    expect.arrayContaining(["whatsapp", "instagram", "facebook_messenger"]),
  );
  // The benefits are body text, none of it bold (d091180e).
  expect(
    nodes(tree, "Text")
      .filter((node) => text(node).startsWith("Share memories"))
      .map((node) => styleOf(node).fontWeight),
  ).toEqual(["400"]);
  useThemeKind("ios");
  const ios = drawn(draw(WelcomeView, { onClose: noop, onContinue: noop }));
  expect(ios).not.toContain(SHAPE_PATHS.cookie12Sided);
  expect(ios).not.toContain(SHAPE_PATHS.sunny);
});

test("Select All on Android is one segment with its meaning as supporting text, clear of the A–Z index's gutter", () => {
  useThemeKind("android");
  const tree = draw(SelectAllRow, { all: false, onToggle: noop });
  const segment = everyNode(tree)[0]!;
  expect(styleOf(segment)).toMatchObject({
    marginLeft: 16,
    marginRight: 34,
    backgroundColor: env.theme.tokens.card,
    borderRadius: 16,
  });
  // M3's two-line item: the label over its meaning as supporting text, Material's Checkbox at the end (DR-17).
  expect(nodes(tree, "Text").map((node) => text(node))).toEqual([
    "Select all chats",
    "Includes every chat on this phone, and chats you link later",
  ]);
  expect(nodes(tree, "Checkbox").map((box) => box.props.value)).toEqual([
    false,
  ]);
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
    legal: null,
    onLegal: (page: string) => calls.push(`legal ${page}`),
    ...extra,
  };
  return { calls, tree: draw(SubscriptionView, props) };
}

const RENEWAL = "It renews every month until you cancel";

test("the plan page on Android: a grouped page, the plan's mark in the hero cookie, the price as the largest text, check bullets on a card, and the terms right above Subscribe", () => {
  useThemeKind("android");
  const { calls, tree } = subscriptionView();
  const [list] = nodes(tree, "LazyColumn");
  expect(fills(list)[0]).toBe(env.theme.tokens.backgroundGrouped);
  // The plan's mark: its glyph in the 12-sided cookie, in the primary colour.
  expect(shapes(tree)).toContainEqual({
    d: SHAPE_PATHS.cookie12Sided,
    fill: env.theme.tokens.primary,
  });
  expect(symbols(tree, "people").length).toBeGreaterThan(0);
  // The price is displaySmall, larger than every other text on the page.
  const price = nodes(tree, "Text").find(
    (node) => text(node) === "$200.00 / month",
  )!;
  expect(styleOf(price).fontSize).toBe(36);
  const sizes = nodes(tree, "Text")
    .filter((node) => node !== price)
    .map((node) => Number(styleOf(node).fontSize));
  expect(Math.max(...sizes)).toBeLessThan(36);
  // What it includes: a check a bullet, on a card in the grouped page's segment colour.
  expect(symbols(tree, "check")).toHaveLength(OFFERS[1]!.features.length);
  const card = nodes(tree, "View").find(
    (node) => styleOf(node).backgroundColor === env.theme.tokens.cardGrouped,
  );
  expect(styleOf(card!).borderRadius).toBe(16);
  expect(text(card)).toContain("What’s included");
  // The renewal terms and the legal links sit in the action area, not in the list.
  expect(said(list)).not.toContain(RENEWAL);
  expect(text(tree)).toContain(RENEWAL);
  const order = everyNode(tree);
  const linkAt = order.findIndex(
    (node) => node.type === "Pressable" && text(node) === "Terms of Service",
  );
  expect(linkAt).toBeGreaterThan(order.indexOf(list as Node));
  expect(linkAt).toBeLessThan(
    order.findIndex((node) => node.type === "ComposeButton"),
  );
  // Compare plans opens All Plans with its chevron.
  const compare = rowOf(tree, "Compare plans");
  expect(nodes(compare.node, "ListItem.TrailingContent")).toHaveLength(1);
  compare.press!();
  expect(calls).toEqual(["plans"]);
  expect(primary(tree).props.accessibilityLabel).toBe(
    "Subscribe for $200.00/month",
  );
  // iOS keeps the terms as the form's footer and the links at its end.
  useThemeKind("ios");
  const ios = subscriptionView().tree;
  expect(
    nodes(ios, "Section").some((node) =>
      text(node.props.footer).includes(RENEWAL),
    ),
  ).toBe(true);
});

test("All Plans on Android: one grouped list of radio items with the prices at their ends, and the links spaced below", () => {
  useThemeKind("android");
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
  const items = nodes(tree, "ListItem");
  expect(
    items.map((item) => text(nodes(item, "ListItem.HeadlineContent"))),
  ).toEqual(["Personal", "Team", "Company"]);
  expect(
    items.map((item) => text(nodes(item, "ListItem.TrailingContent"))),
  ).toEqual(["$20.00 / month", "$200.00 / month", "$999.99 / month"]);
  expect(items.map((item) => item.props.colors)).toMatchObject([
    { containerColor: env.theme.tokens.container },
    { containerColor: "transparent" },
    { containerColor: "transparent" },
  ]);
  // One group: no plan is a section title of its own any more.
  expect(
    nodes(tree, "ComposeText").filter((node) => text(node) === "Team"),
  ).toHaveLength(1);
  expect(fills(nodes(tree, "LazyColumn")[0])[0]).toBe(
    env.theme.tokens.backgroundGrouped,
  );
  // Enterprise sits a group's gap under the plans.
  const enterprise = nodes(tree, "View").find(
    (node) => styleOf(node).paddingTop === 24,
  );
  expect(text(enterprise)).toContain("Enterprise");
  (modifierOf(items[2]!, "selectable").eventListener as () => void)();
  expect(chosen).toEqual(["company"]);
});

test("an unpriced plan on Android says so first in its bullets and shows no price at its end", () => {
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
  const items = nodes(tree, "ListItem");
  expect(nodes(items[0], "ListItem.TrailingContent")).toHaveLength(0);
  expect(text(nodes(items[0], "ListItem.SupportingContent"))).toMatch(
    /^Price shown by the store\n• 1 seat, just you/u,
  );
});

test("the invite page on Android: the outlined field on the grouped page, then the addresses as a group of rows with their initials", () => {
  useThemeKind("android");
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
  const [list] = nodes(tree, "LazyColumn");
  // The page, then the two address segments and the share link's, all white on the grouped page.
  expect(fills(list)).toEqual([
    env.theme.tokens.backgroundGrouped,
    env.theme.tokens.cardGrouped,
    env.theme.tokens.cardGrouped,
    env.theme.tokens.cardGrouped,
  ]);
  // The field has no card: its column carries no fill.
  const field = nodes(tree, "OutlinedTextField")[0]!;
  const holder = nodes(list, "Column").find((column) =>
    nodes(column, "OutlinedTextField").includes(field),
  );
  expect(fills(holder).length).toBe(0);
  const addresses = nodes(tree, "ListItem").filter((item) =>
    /^[A-Z]$/u.test(text(nodes(item, "ListItem.LeadingContent"))),
  );
  expect(addresses).toHaveLength(2);
  expect(text(nodes(addresses[0], "ListItem.LeadingContent"))).toBe("A");
  expect(said(tree)).toContain("Invites go out when your Space is made.");
});

test("the Space's plan row leads its page with M3's chevron for the owner", () => {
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
  expect(nodes(first?.node, "ListItem.TrailingContent")).toHaveLength(1);
  first!.press!();
  expect(opened).toEqual(["plan"]);
});

test("the join page on Android: M3's loading indicator while it joins, then the answer's glyph in the hero shape over its words", () => {
  useThemeKind("android");
  const props = { onRetry: noop, onChats: noop, onClose: noop };
  const joining = draw(JoinLinkView, { ...props, state: "joining" });
  expect(nodes(joining, "LoadingIndicator")).toHaveLength(1);
  expect(text(joining)).toContain("Joining the Space…");
  const invalid = draw(JoinLinkView, { ...props, state: "invalid" });
  expect(drawn(invalid)).toEqual([SHAPE_PATHS.cookie12Sided]);
  expect(symbols(invalid, "link")).toHaveLength(1);
  expect(text(invalid)).toContain("This invite link no longer works.");
  useThemeKind("ios");
  expect(drawn(draw(JoinLinkView, { ...props, state: "invalid" }))).toEqual([]);
});
