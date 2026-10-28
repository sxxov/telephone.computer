import { expect, test } from "bun:test";
import "./ui.support";
import {
  barButton,
  call,
  formRows,
  pressRow,
  primary,
  said,
  waitFor,
} from "./space-native.support";
import { feature } from "./chats.support";
import {
  decorations,
  draw,
  everyNode,
  nodes,
  pressable,
  symbols,
  text,
  useThemeKind,
  type Node,
  type ThemeKind,
} from "./ui.support";
import { STORE_PLANS } from "@common/contracts/plans";
import {
  changePlanNote,
  fixedPlanNote,
  manageLabel,
  offerFor,
  planOffers,
  priceLine,
  renewalNote,
  restoreText,
  seatsNote,
  subscribeLabel,
} from "../../../packages/client/messenger/src/features/groups/plans";
import { createHandlers } from "../../../packages/client/messenger/src/features/groups/hooks/createHandlers";
import { CreationTimeout } from "../../../packages/client/messenger/src/features/groups/creation";
import { changePlanHref } from "../../../packages/client/messenger/src/features/billing/plans-route";
import {
  FLOW_ROUTES,
  giftHref,
} from "../../../packages/client/messenger/src/features/groups/steps";

// The plan screens of the billing track (BP-05, C134): All Plans and the
// subscription step on the catalogue and the store's prices, an existing
// Space's Plans screen, and Enterprise's Contact us. The views are
// render-only; the screens' hooks feed them.

const flow = "groups/components/flow";
const PlansView = await feature(`${flow}/PlansView.tsx`, "PlansView");
const SubscriptionView = await feature(
  `${flow}/SubscriptionView.tsx`,
  "SubscriptionView",
);
const ChangePlanView = await feature(
  `${flow}/ChangePlanView.tsx`,
  "ChangePlanView",
);

const KINDS: ThemeKind[] = ["ios", "android"];
const PRICES = { personal: "$20.00", team: "$200.00", company: "$999.99" };
const OFFERS = planOffers(PRICES);

/** The plan cards that are a choice: what a screen reader calls each radio, and whether it is chosen. */
function cards(tree: unknown): { label: string; checked: unknown }[] {
  return nodes(tree, "Pressable")
    .filter((node) => node.props.accessibilityRole === "radio")
    .map((node) => ({
      label: String(node.props.accessibilityLabel),
      checked: (node.props.accessibilityState as { checked?: boolean }).checked,
    }));
}

/** The title the page gives its bar (the large title on both platforms). */
function titleOf(tree: unknown): unknown {
  return nodes(tree, "Stack.Screen")
    .map((node) => (node.props.options as { title?: unknown }).title)
    .find((title) => title !== undefined);
}

/**
 * The words of a page in document order, a Material button's label among them
 * (Compose draws it from a prop), and where each of `parts` first shows in them.
 */
function positions(tree: unknown, parts: readonly string[]): number[] {
  const words = everyNode(tree)
    .flatMap((node) => [
      ...(node.type === "ButtonView" ? [String(node.props.label)] : []),
      ...[node.props.children]
        .flat()
        .filter((child) => typeof child === "string"),
    ])
    .join("\n")
    // A row's supporting text keeps its last words tied with no-break spaces (AD3-3).
    .replaceAll("\u00A0", " ");
  return parts.map((part) => {
    const at = words.indexOf(part);
    if (at < 0) throw new Error(`The page does not say ${part}`);
    return at;
  });
}

/** Numbers in rising order, as `positions` reads blocks drawn in that order. */
const rising = (at: readonly number[]) =>
  at.every((value, index) => index === 0 || value > at[index - 1]!);

/** The bar's overflow menu items, by their words. */
function menuItems(tree: unknown): Node[] {
  return nodes(tree, "Stack.Toolbar.MenuAction");
}

/** The links under the plans (Terms, Privacy, Contact us): React Native links, not rows. */
function links(tree: unknown): string[] {
  return nodes(tree, "Pressable")
    .filter((node) => node.props.accessibilityRole === "link")
    .map((node) => String(node.props.accessibilityLabel ?? text(node)));
}

function pressLink(tree: unknown, label: string): void {
  const found = nodes(tree, "Pressable").find(
    (node) =>
      node.props.accessibilityRole === "link" &&
      (node.props.accessibilityLabel === label || text(node) === label),
  );
  if (found === undefined) throw new Error(`No link ${label}`);
  call(found);
}

test("the plans are the catalogue's: seats for whom, messages, the import gift and support as bullets, and the store's price", () => {
  expect(OFFERS.map((offer) => offer.id)).toEqual([
    "personal",
    "team",
    "company",
  ]);
  for (const offer of OFFERS) {
    expect(offer.seats).toBe(STORE_PLANS[offer.id].seats);
    expect(offer.monthlyMessages).toBe(STORE_PLANS[offer.id].monthlyMessages);
    expect(offer.support).toBe(STORE_PLANS[offer.id].support);
  }
  expect(OFFERS.map((offer) => offer.features)).toEqual([
    [
      "1 seat, just you",
      "50,000 AI-memorised messages a month",
      "A one-time gift of 10,000 messages for your chat history",
    ],
    [
      "10 seats: you and 9 others",
      "1,000,000 AI-memorised messages a month",
      "A one-time gift of 100,000 messages for your chat history",
      "Priority support",
    ],
    [
      "100 seats: you and 99 others",
      "5,000,000 AI-memorised messages a month",
      "A one-time gift of 1,000,000 messages for your chat history",
      "On-call support",
    ],
  ]);
  expect(OFFERS.map(priceLine)).toEqual([
    "$20.00 / month",
    "$200.00 / month",
    "$999.99 / month",
  ]);
  // Until the store has given a price the page says so, never a made-up one, and the button carries no price.
  const unpriced = planOffers({})[0]!;
  expect(priceLine(unpriced)).toBe("Price shown by the store");
  expect(subscribeLabel(unpriced)).toBe("Subscribe");
  expect(subscribeLabel(offerFor(OFFERS, "team"))).toBe(
    "Subscribe for $200.00/month",
  );
  expect(renewalNote(offerFor(OFFERS, "team"), "android")).toBe(
    "$200.00 a month, billed to you as the Space owner through Google Play. It renews every month until you cancel; cancel anytime in Google Play.",
  );
  expect(renewalNote(unpriced, "ios")).toContain("through App Store");
  // While the store is asked, a plan without a price waits for it (its card draws a placeholder line); one that has its price does not.
  expect(unpriced.priceLoading).toBe(false);
  expect(
    planOffers({ team: "$200.00" }, true).map((offer) => offer.priceLoading),
  ).toEqual([true, false, true]);
  expect(OFFERS.every((offer) => !offer.priceLoading)).toBe(true);
  expect(() => offerFor([], "team")).toThrow("No plan team");
  // No yearly plan: the stores sell months only.
  expect(JSON.stringify(OFFERS)).not.toMatch(/year/iu);
});

test("a plan too small for who was invited says so and names the plan that fits", () => {
  const personal = offerFor(OFFERS, "personal");
  const team = offerFor(OFFERS, "team");
  expect(seatsNote(team, 3, team)).toBeNull();
  expect(seatsNote(personal, 3, team)).toBe(
    "Personal is just for you, so the 2 people you invited can't join. Team has room for them.",
  );
  expect(seatsNote(team, 12, offerFor(OFFERS, "company"))).toBe(
    "Team has 10 seats, so not all of the 11 people you invited can join. Company has room for them.",
  );
});

function plansView(extra: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const props = {
    plans: OFFERS,
    plan: "personal",
    onPlan: (plan: string) => calls.push(`plan ${plan}`),
    onChoose: () => calls.push("choose"),
    onRestore: () => calls.push("restore"),
    note: "",
    status: "",
    legal: null,
    onLegal: (page: string) => calls.push(`legal ${page}`),
    onContact: () => calls.push("contact"),
    ...extra,
  };
  return { calls, tree: draw(PlansView, props) };
}

const CARDS = [
  { label: "Personal, $20.00 / month", checked: true },
  { label: "Team, $200.00 / month", checked: false },
  { label: "Company, $999.99 / month", checked: false },
];

test("All Plans shows every plan as a card with its icon, the store's price and its bullets, one chosen as a radio, then Enterprise and the legal pages as links at the very bottom", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { calls, tree } = plansView();
    expect(titleOf(tree)).toBe("All Plans");
    // Every plan is a card that is a radio to a screen reader, the chosen one checked (§0 R-5, R3-54, R3-55).
    expect(cards(tree)).toEqual(CARDS);
    // Each card has its plan's icon: one person, a team, a company.
    for (const icon of ["person", "people", "work"] as const)
      expect(symbols(tree, icon)).toHaveLength(1);
    // What each plan includes is a checked list of its own points, not one string of "•" lines.
    const points = OFFERS.flatMap((offer) => offer.features);
    expect(symbols(tree, "check")).toHaveLength(points.length);
    for (const point of points) expect(said(tree)).toContain(point);
    expect(said(tree)).not.toContain("•");
    // The cards in the catalogue's order, then Enterprise, then the legal links at the very bottom.
    expect(
      rising(
        positions(tree, [
          "Personal",
          "Team",
          "Company",
          "Enterprise: more seats",
          "Terms of Service",
          "Privacy Policy",
        ]),
      ),
    ).toBe(true);
    call(pressable(tree, "Company, $999.99 / month"));
    expect(links(tree)).toEqual([
      "Contact us",
      "Terms of Service",
      "Privacy Policy",
    ]);
    pressLink(tree, "Contact us");
    pressLink(tree, "Terms of Service");
    pressLink(tree, "Privacy Policy");
    expect(calls).toEqual([
      "plan company",
      "contact",
      "legal terms",
      "legal privacy",
    ]);
    // The one primary takes the plan back to Your Space, named.
    expect(primary(tree).props.accessibilityLabel).toBe(
      "Continue with Personal",
    );
    call(primary(tree));
    expect(calls.at(-1)).toBe("choose");
    const team = plansView({ plan: "team" }).tree;
    expect(primary(team).props.accessibilityLabel).toBe("Continue with Team");
    expect(cards(team).map((card) => card.checked)).toEqual([
      false,
      true,
      false,
    ]);
  }
});

test("Restore purchase is a text button above Continue on All Plans, and what it found shows under the plans", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { calls, tree } = plansView({ note: restoreText("android") });
    // The quiet button right before the primary, in the action area.
    const labels = nodes(tree, "Pressable").map(
      (node) => node.props.accessibilityLabel,
    );
    expect(labels.slice(-2)).toEqual([
      "Restore purchase",
      "Continue with Personal",
    ]);
    call(pressable(tree, "Restore purchase"));
    expect(calls).toEqual(["restore"]);
    expect(nodes(tree, "Stack.Toolbar.MenuAction")).toHaveLength(0);
    expect(said(tree)).toContain("Google Account");
  }
  useThemeKind("ios");
  expect(said(plansView({ legal: "terms" }).tree)).toContain(
    "The Terms of Service will be available at launch.",
  );
});

function subscriptionView(extra: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const props = {
    name: "Family",
    icon: null,
    summary: "3 chats · 2 invited",
    plan: offerFor(OFFERS, "team"),
    seats: null,
    onNotNow: () => calls.push("not now"),
    onPlans: () => calls.push("plans"),
    onSubscribe: () => calls.push("subscribe"),
    subscribing: false,
    stuck: null,
    canSubscribe: true,
    status: "",
    onRestore: () => calls.push("restore"),
    note: "",
    renewal: renewalNote(offerFor(OFFERS, "team"), "ios"),
    legal: null,
    onLegal: (page: string) => calls.push(`legal ${page}`),
    ...extra,
  };
  return { calls, tree: draw(SubscriptionView, props) };
}

test("Your Space has the same blocks in the same order on both platforms: the plan, the seats warning, See all plans, what a try came to, the renewal terms, the Space it is for, then the legal links", () => {
  const seats = {
    note: "Personal is just for you, so the 2 people you invited can't join. Team has room for them.",
    fits: offerFor(OFFERS, "team"),
    onSwitch: () => undefined,
  };
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { tree } = subscriptionView({
      plan: offerFor(OFFERS, "personal"),
      seats,
      note: "Waiting for the store.",
      renewal: renewalNote(offerFor(OFFERS, "personal"), "ios"),
    });
    const order = positions(tree, [
      "Step 4 of 4",
      "Personal",
      "1 seat, just you",
      "is just for you",
      "Choose Team",
      "See all plans",
      "Waiting for the store.",
      "It renews every month",
      "Family",
      "3 chats · 2 invited",
      "Terms of Service",
    ]);
    expect(rising(order)).toBe(true);
  }
});

test("Your Space: the step, the plan as a card with its icon, store price and bullets, the Space it is for, and Subscribe with the price on it", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { calls, tree } = subscriptionView({
      icon: { icon: "heart", tone: 2 },
    });
    const said_ = said(tree);
    expect(titleOf(tree)).toBe("Your Space");
    expect(said_).toContain("Step 4 of 4");
    // The plan is one card drawn as the chosen choice, its radio on (AD0-79: what is being bought is marked),
    // with the plan's icon (Team: people); choosing another is All Plans', which a press on it opens.
    expect(cards(tree)).toEqual([
      { label: "Team, $200.00 / month", checked: true },
    ]);
    expect(symbols(tree, "people")).toHaveLength(1);
    for (const point of offerFor(OFFERS, "team").features)
      expect(said_).toContain(point);
    expect(symbols(tree, "check")).toHaveLength(4);
    expect(said_).toContain(
      "It renews every month until you cancel; cancel anytime in the App Store.",
    );
    // The Space it is for: its own icon (a heart) and its name over its chats.
    expect(symbols(tree, "heart")).toHaveLength(1);
    expect(said_).toContain("3 chats · 2 invited");
    expect(said_).not.toMatch(/free trial|\[PRICE\]|limited time/iu);
    // Skip (every flow page's one decline, AD0-78) dismisses; See all plans opens All Plans; Restore purchase is in the overflow menu only (its
    // symbol is at once on iOS, and drawn first on Android).
    call(barButton(tree, "Skip"));
    call(pressable(tree, "See all plans"));
    if (kind === "ios") call(nodes(tree, "Stack.Toolbar.MenuAction")[0]!);
    expect(calls).toEqual(
      kind === "ios" ? ["not now", "plans", "restore"] : ["not now", "plans"],
    );
    expect(
      nodes(tree, "Pressable").some(
        (node) => node.props.accessibilityLabel === "Restore purchase",
      ),
    ).toBe(false);
    expect(links(tree)).toEqual(["Terms of Service", "Privacy Policy"]);
    pressLink(tree, "Privacy Policy");
    expect(calls.at(-1)).toBe("legal privacy");
    expect(primary(tree).props).toMatchObject({
      accessibilityLabel: "Subscribe for $200.00/month",
      disabled: false,
    });
    call(primary(tree));
    expect(calls.at(-1)).toBe("subscribe");
    expect(decorations(tree)).toEqual([]);
  }
  // With no icon chosen the first letter of the name is drawn, and an unpriced plan says so.
  useThemeKind("ios");
  const plain = subscriptionView({ plan: planOffers({})[1] });
  expect(nodes(plain.tree, "Text").some((node) => text(node) === "F")).toBe(
    true,
  );
  expect(said(plain.tree)).toContain("Price shown by the store");
  expect(primary(plain.tree).props.accessibilityLabel).toBe("Subscribe");
});

test("a plan too small for who was invited warns in a callout on Your Space and offers the plan that fits in one tap", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const note =
      "Personal is just for you, so the 2 people you invited can't join. Team has room for them.";
    const { calls, tree } = subscriptionView({
      plan: offerFor(OFFERS, "personal"),
      seats: {
        note,
        fits: offerFor(OFFERS, "team"),
        onSwitch: () => calls.push("switch"),
      },
    });
    expect(said(tree)).toContain(note);
    expect(symbols(tree, "warning")).toHaveLength(1);
    call(pressable(tree, "Choose Team"));
    expect(calls).toEqual(["switch"]);
    const fits = subscriptionView().tree;
    expect(said(fits)).not.toContain("is just for you");
    expect(symbols(fits, "warning")).toHaveLength(0);
  }
});

test("Subscribe waits behind the system spinner while it runs, and past its budget the reason and the way on replace the spinner", () => {
  useThemeKind("ios");
  const busy = subscriptionView({ subscribing: true });
  expect(primary(busy.tree).props).toMatchObject({
    accessibilityLabel: "Subscribing…",
    disabled: true,
  });
  expect(waitFor(busy.tree, "Creating your Space…")).toHaveLength(1);
  const reason =
    "Creating your Space is taking longer than it should. Check your connection and try again: nothing is repeated.";
  const stuck = subscriptionView({ stuck: "creation_timeout", status: reason });
  expect(said(stuck.tree)).not.toContain("Creating your Space…");
  expect(waitFor(stuck.tree, "Creating your Space…")).toHaveLength(0);
  expect(said(stuck.tree)).toContain(reason);
  expect(primary(stuck.tree).props).toMatchObject({
    accessibilityLabel: "Try again",
    disabled: false,
  });
  call(primary(stuck.tree));
  expect(stuck.calls).toEqual(["subscribe"]);
  const missing = subscriptionView({
    canSubscribe: false,
    status: "Sign in to use Spaces.",
  });
  expect(primary(missing.tree).props.disabled).toBe(true);
  expect(said(missing.tree)).toContain("Sign in to use Spaces.");
  expect(said(subscriptionView({ note: restoreText("ios") }).tree)).toContain(
    "No earlier purchase found for this Apple Account.",
  );
  const legal = subscriptionView({ legal: "privacy" });
  expect(said(legal.tree)).toContain(
    "The Privacy Policy will be available at launch.",
  );
});

/** The Space's own Plans screen on a team Space paying through the store, with the plans' changes live. */
function changePlanView(
  extra: r<Record<string, unknown>> = {},
  changes: r<Record<string, unknown>> = {},
) {
  const calls: string[] = [];
  const props = {
    plans: OFFERS,
    current: "team",
    mode: {
      kind: "store",
      changes: {
        renews: "Nov 3",
        pending: null,
        busy: false,
        onChange: (plan: string) => calls.push(`change:${plan}`),
        ...changes,
      },
    },
    note: "",
    status: "",
    platform: "ios",
    onManage: () => calls.push("manage"),
    onContact: () => calls.push("contact"),
    ...extra,
  };
  return { calls, tree: draw(ChangePlanView, props) };
}

/** A plan's own row on a Space's Plans screen: its price over what it includes. */
/** The plan changes the page offers: each card's own button, by its label. */
const changeButtons = (tree: unknown) =>
  nodes(tree, "Pressable").filter((node) =>
    /^(Up|Down)grade to /u.test(String(node.props.accessibilityLabel)),
  );
const changeLabels = (tree: unknown) =>
  changeButtons(tree).map((node) => String(node.props.accessibilityLabel));

test("a Space's own Plans screen shows every plan with its icon and the one it has named, none to choose, and the store's page to manage the subscription", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const platform = kind === "android" ? "android" : "ios";
    const { calls, tree } = changePlanView({ platform });
    const said_ = said(tree);
    // The plan the Space has is marked by the card's own status, "Current plan", as the kit's plan cards mark it, not in
    // the card's title (AD2-19).
    expect(said_).toContain("Current plan");
    expect(said_).not.toContain("Team · Current plan");
    for (const line of ["Personal", "Company", "$20.00 / month", "Enterprise"])
      expect(said_).toContain(line);
    for (const icon of ["person", "people", "work"] as const)
      expect(symbols(tree, icon).length).toBeGreaterThan(0);
    // Every plan is a card, as on All Plans (R3-55), and none is a choice: no radio, no check.
    expect(cards(tree)).toEqual([]);
    expect(nodes(tree, "RadioButton")).toHaveLength(0);
    expect(nodes(tree, "Checkbox")).toHaveLength(0);
    expect(said_.match(/AI-memorised/gu)?.length).toBe(3);
    pressRow(tree, manageLabel(platform));
    pressRow(tree, "Contact us about Enterprise");
    expect(calls).toEqual(["manage", "contact"]);
    expect(said_).toContain(changePlanNote(platform));
    expect(manageLabel(platform)).toBe(
      platform === "ios" ? "Manage in the App Store" : "Manage in Google Play",
    );
  }
  // Until the Space's plan is known no plan is called current.
  useThemeKind("ios");
  const unknown = changePlanView({ current: null, mode: { kind: "loading" } });
  expect(said(unknown.tree)).not.toContain("Current plan");
  // And nothing is offered or said about changing it.
  expect(said(unknown.tree)).not.toContain("Upgrade");
  expect(said(unknown.tree)).not.toContain("Manage in");
});

test("every other plan offers Upgrade or Downgrade by its size, an upgrade starting now and a downgrade at the renewal, and each press names the plan", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { calls, tree } = changePlanView();
    const labels = changeLabels(tree);
    // Team is the current plan: Personal is below it, Company above, each card saying when its change starts.
    expect(labels.sort()).toEqual([
      "Downgrade to Personal",
      "Upgrade to Company",
    ]);
    expect(said(tree)).toContain("Starts Nov 3");
    expect(said(tree)).toContain("Starts now");
    call(pressable(tree, "Upgrade to Company"));
    call(pressable(tree, "Downgrade to Personal"));
    expect(calls).toEqual(["change:company", "change:personal"]);
  }
  // The smallest plan can only go up, the largest only down.
  useThemeKind("ios");
  expect(
    changeLabels(changePlanView({ current: "personal" }).tree).sort(),
  ).toEqual(["Upgrade to Company", "Upgrade to Team"]);
  expect(
    changeLabels(changePlanView({ current: "company" }).tree).sort(),
  ).toEqual(["Downgrade to Personal", "Downgrade to Team"]);
});

test("a downgrade waiting for the renewal shows on the plan it goes to and on the plan the Space has, and that plan offers no second downgrade", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { tree } = changePlanView({}, { pending: "personal" });
    const said_ = said(tree);
    expect(said_).toContain("Personal · Starts Nov 3");
    expect(said_).toContain("Changes to Personal on Nov 3.");
    expect(said_).toContain("Current plan");
    expect(said_).not.toContain("Team · Current plan");
    // Upgrading from here is still possible; no second downgrade.
    expect(changeLabels(tree)).toEqual(["Upgrade to Company"]);
  }
  // Without a pending plan the title is the plan's name alone.
  useThemeKind("ios");
  expect(said(changePlanView().tree)).not.toContain("Starts Nov 3\n");
});

test("while a change runs its rows are disabled with a spinner, and what the last change came to shows under the plans", () => {
  useThemeKind("ios");
  const busy = changePlanView({}, { busy: true });
  const buttons = changeButtons(busy.tree);
  expect(buttons.length).toBeGreaterThan(0);
  for (const button of buttons)
    expect(button.props.accessibilityState).toMatchObject({ disabled: true });
  for (const kind of KINDS) {
    useThemeKind(kind);
    const done = changePlanView({
      note: "Your plan is now Company.",
      status: "The change did not go through. Try again.",
    });
    const said_ = said(done.tree);
    expect(said_).toContain("Your plan is now Company.");
    expect(said_).toContain("The change did not go through. Try again.");
  }
});

test("a Space whose plan is not a store subscription of this phone says why it cannot be changed here, and offers no change or store page", () => {
  for (const reason of ["granted", "other_store", "inactive"] as const) {
    for (const kind of KINDS) {
      useThemeKind(kind);
      const platform = kind === "android" ? "android" : "ios";
      const { tree } = changePlanView({
        mode: { kind: "fixed", reason },
        platform,
      });
      expect(said(tree)).toContain(fixedPlanNote(reason, platform));
      const labels = formRows(tree).map((row) => row.label);
      expect(labels.some((label) => /^(Up|Down)grade/.test(label))).toBe(false);
      expect(labels.some((label) => label.startsWith("Manage in"))).toBe(false);
    }
  }
  expect(fixedPlanNote("granted", "ios")).toBe(
    "This plan was set up for you, so it can't be changed in the app.",
  );
  // Another store's subscription names the store it is in.
  expect(fixedPlanNote("other_store", "android")).toContain("the App Store");
  expect(fixedPlanNote("other_store", "ios")).toContain("Google Play");
});

test("Upgrade opens a Space's Plans route by its id, and the gift follows the purchase in the flow's own stack", () => {
  expect(changePlanHref("group-1")).toEqual({
    pathname: "/plans",
    params: { groupId: "group-1" },
  });
  // The gift follows the purchase inside the flow's own stack, carrying the Space and whether to open it after.
  expect(giftHref("group-1", false)).toEqual({
    pathname: FLOW_ROUTES.gift,
    params: { groupId: "group-1" },
  });
  expect(giftHref("group-1", true)).toEqual({
    pathname: FLOW_ROUTES.gift,
    params: { groupId: "group-1", share: "1" },
  });
});

/** What a screen sees of one try at creating the Space: where it went on to, and what it said. */
function created() {
  const seen = {
    gifts: [] as { groupId: string; share: boolean }[],
    status: [] as string[],
    stuck: [] as (string | null)[],
  };
  const handlers = createHandlers(
    { toGift: (groupId, share) => seen.gifts.push({ groupId, share }) },
    (status) => seen.status.push(status),
    (stuck) => seen.stuck.push(stuck),
  );
  return { seen, handlers };
}

test("a Space that was made goes on to the import gift, and opens after it when its plan had no seat for the people invited", () => {
  const plain = created();
  plain.handlers.onSuccess({
    kind: "created",
    groupId: "group-1",
    seatsRefused: false,
  });
  expect(plain.seen.gifts).toEqual([{ groupId: "group-1", share: false }]);
  expect(plain.seen.status).toEqual([""]);
  const full = created();
  full.handlers.onSuccess({
    kind: "created",
    groupId: "group-2",
    seatsRefused: true,
  });
  expect(full.seen.gifts).toEqual([{ groupId: "group-2", share: true }]);
});

test("a try that did not make the Space stays on the step with what went wrong, and a creation past its budget offers the way on", () => {
  const failed = created();
  failed.handlers.onSuccess({
    kind: "create_failed",
    outcome: "entitlement_required",
  });
  expect(failed.seen.gifts).toEqual([]);
  expect(failed.seen.status).toEqual([
    "A Space needs an active subscription on this account.",
  ]);
  const slow = created();
  slow.handlers.onError(new CreationTimeout());
  expect(slow.seen.stuck).toEqual(["creation_timeout"]);
  expect(slow.seen.gifts).toEqual([]);
  const broken = created();
  broken.handlers.onError(new Error("network"));
  expect(broken.seen.stuck).toEqual([null]);
});
