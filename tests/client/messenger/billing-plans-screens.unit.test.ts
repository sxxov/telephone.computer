import { expect, test } from "bun:test";
import "./ui.support";
import {
  barButton,
  call,
  formRows,
  pressRow,
  primary,
  rowOf,
  said,
  waitFor,
} from "./space-native.support";
import { feature } from "./chats.support";
import {
  decorations,
  draw,
  nodes,
  symbols,
  text,
  useThemeKind,
  type Node,
  type ThemeKind,
} from "./ui.support";
import { STORE_PLANS } from "@common/contracts/plans";
import { ICONS } from "../../../packages/client/messenger/src/ui/icons";
import {
  changePlanNote,
  fixedPlanNote,
  manageLabel,
  offerFor,
  planBullets,
  planDetails,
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

/** The marks on chosen rows: the check on iOS, a ticked checkbox on Android. */
function ticked(tree: unknown, kind: ThemeKind): Node[] {
  return kind.startsWith("ios")
    ? nodes(tree, "SwiftImage").filter(
        (node) => node.props.systemName === ICONS.check.ios,
      )
    : nodes(tree, "Checkbox").filter((node) => node.props.value === true);
}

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
  expect(planBullets(offerFor(OFFERS, "personal"))).toBe(
    "• 1 seat, just you\n• 50,000 AI-memorised messages a month\n• A one-time gift of 10,000 messages for your chat history",
  );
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

const LABELS = {
  personal: `Personal, chosen: $20.00 / month. ${planDetails(offerFor(OFFERS, "personal"))}`,
  team: `Team: $200.00 / month. ${planDetails(offerFor(OFFERS, "team"))}`,
  teamChosen: `Team, chosen: $200.00 / month. ${planDetails(offerFor(OFFERS, "team"))}`,
  company: `Company: $999.99 / month. ${planDetails(offerFor(OFFERS, "company"))}`,
};

test("All Plans lists the three plans with bullets and one chosen as a radio, then Enterprise and the legal pages as links", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { calls, tree } = plansView();
    const said_ = said(tree);
    for (const line of ["Personal", "Team", "Company", "$200.00 / month"])
      expect(said_).toContain(line);
    expect(said_).toContain("• 10 seats: you and 9 others");
    expect(said_).toContain("Enterprise: more seats, custom limits");
    // The bottom action's button is a native button too, and no row of the list.
    expect(
      formRows(tree)
        .map((row) => row.label)
        .filter((label) => !label.startsWith("Choose ")),
    ).toEqual([LABELS.personal, LABELS.team, LABELS.company]);
    // Android draws Material's radio buttons, the chosen one selected; iOS the system's check on the chosen row.
    if (kind === "android") {
      expect(
        nodes(tree, "RadioButton").map((node) => node.props.selected),
      ).toEqual([true, false, false]);
      expect(nodes(tree, "Checkbox")).toHaveLength(0);
    } else expect(ticked(tree, kind)).toHaveLength(1);
    // No plan row carries an icon.
    expect(
      nodes(tree, "SwiftImage").filter(
        (n) => n.props.systemName === ICONS.mail.ios,
      ),
    ).toHaveLength(0);
    pressRow(tree, LABELS.company);
    expect(links(tree)).toEqual([
      "Contact us about Enterprise",
      "Terms of Service",
      "Privacy Policy",
    ]);
    pressLink(tree, "Contact us about Enterprise");
    pressLink(tree, "Terms of Service");
    pressLink(tree, "Privacy Policy");
    expect(calls).toEqual([
      "plan company",
      "contact",
      "legal terms",
      "legal privacy",
    ]);
    expect(primary(tree).props.accessibilityLabel).toBe("Choose Personal");
    call(primary(tree));
    expect(calls.at(-1)).toBe("choose");
    expect(
      primary(plansView({ plan: "team" }).tree).props.accessibilityLabel,
    ).toBe("Choose Team");
    expect(
      rowOf(plansView({ plan: "team" }).tree, LABELS.teamChosen),
    ).toBeDefined();
  }
});

test("Restore purchase is in the bar's overflow menu on All Plans, and what it found shows under the plans", () => {
  // The menu's symbol is the SF Symbol on iOS at once; Android draws its Material Symbol first (`useNativeSymbol`).
  useThemeKind("ios");
  const { calls, tree } = plansView({ note: restoreText("android") });
  expect(menuItems(tree).map((node) => text(node))).toEqual([
    "Restore purchase",
  ]);
  call(menuItems(tree)[0]!);
  expect(calls).toEqual(["restore"]);
  expect(said(tree)).toContain("Google Account");
  expect(
    nodes(tree, "Pressable").some((node) => text(node) === "Restore purchase"),
  ).toBe(false);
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
    legal: null,
    onLegal: (page: string) => calls.push(`legal ${page}`),
    ...extra,
  };
  return { calls, tree: draw(SubscriptionView, props) };
}

test("on Android Compare plans comes right after what the plan includes, before the Space, so it shows above the terms at first view; iOS keeps it after the Space", () => {
  const order = (kind: ThemeKind) => {
    useThemeKind(kind);
    const labels = formRows(subscriptionView().tree).map((row) => row.label);
    return {
      compare: labels.indexOf("Compare plans"),
      space: labels.findIndex((label) => label.startsWith("Family")),
    };
  };
  const android = order("android");
  expect(android.compare).toBeGreaterThanOrEqual(0);
  expect(android.compare).toBeLessThan(android.space);
  const ios = order("ios");
  expect(ios.space).toBeGreaterThanOrEqual(0);
  expect(ios.space).toBeLessThan(ios.compare);
});

test("the plan page: the plan's icon over its name, the store's price, the features as bullets, and Subscribe with the price on it", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { calls, tree } = subscriptionView({
      icon: { icon: "heart", tone: 2 },
    });
    const said_ = said(tree);
    expect(said_).toContain("Step 4 of 4");
    // The plan icon (Team: people) sits above the plan's name.
    expect(symbols(tree, "people").length).toBeGreaterThan(0);
    for (const line of [
      "Team",
      "$200.00",
      " / month",
      "For “Family”",
      "10 seats: you and 9 others",
      "1,000,000 AI-memorised messages a month",
      "A one-time gift of 100,000 messages for your chat history",
      "Priority support",
      "Family",
      "3 chats · 2 invited",
    ])
      expect(said_).toContain(line);
    expect(said_).toContain(
      `It renews every month until you cancel; cancel anytime in ${kind === "android" ? "Google Play" : "the App Store"}.`,
    );
    expect(symbols(tree, "heart")).toHaveLength(1);
    expect(said_).not.toMatch(/free trial|\[PRICE\]|limited time/iu);
    // Not now dismisses; Compare plans opens All Plans; Restore purchase is in the overflow menu only (its
    // symbol is at once on iOS, and drawn first on Android).
    call(barButton(tree, "Not now"));
    pressRow(tree, "Compare plans");
    if (kind === "ios") call(menuItems(tree)[0]!);
    expect(calls).toEqual(
      kind === "ios" ? ["not now", "plans", "restore"] : ["not now", "plans"],
    );
    expect(
      nodes(tree, "Pressable").some(
        (node) => text(node) === "Restore purchase",
      ),
    ).toBe(false);
    expect(links(tree)).toEqual(["Terms of Service", "Privacy Policy"]);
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

test("a plan too small for who was invited warns on the plan page and offers the plan that fits in one tap", () => {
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
    pressRow(tree, "Choose Team");
    expect(calls).toEqual(["switch"]);
    expect(said(subscriptionView().tree)).not.toContain("is just for you");
  }
});

test("Subscribe waits behind the system spinner while it runs, and past its budget the reason and the way on replace the spinner", () => {
  useThemeKind("ios");
  const busy = subscriptionView({ subscribing: true });
  expect(primary(busy.tree).props).toMatchObject({
    accessibilityLabel: "Subscribing…",
    disabled: true,
  });
  expect(waitFor(busy.tree, "Creating your Space…")).toHaveLength(0);
  expect(said(busy.tree)).toContain("Creating your Space…");
  const reason =
    "Creating your Space is taking longer than it should. Check your connection and try again: nothing is repeated.";
  const stuck = subscriptionView({ stuck: "creation_timeout", status: reason });
  expect(said(stuck.tree)).not.toContain("Creating your Space…");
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
    onManage: () => calls.push("manage"),
    onContact: () => calls.push("contact"),
    ...extra,
  };
  return { calls, tree: draw(ChangePlanView, props) };
}

test("a Space's own Plans screen shows every plan with the one it has marked, none to choose, and the store's page to manage the subscription", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const platform = kind === "android" ? "android" : "ios";
    const { calls, tree } = changePlanView();
    const said_ = said(tree);
    expect(said_).toContain("Team · Current plan");
    for (const line of ["Personal", "Company", "$20.00 / month", "Enterprise"])
      expect(said_).toContain(line);
    expect(ticked(tree, kind)).toHaveLength(1);
    // Nothing is a choice: no Checkbox on Android's other plans, and no plan row presses.
    expect(nodes(tree, "Checkbox")).toHaveLength(kind === "android" ? 1 : 0);
    const planRows = formRows(tree).filter((row) =>
      row.label.includes("AI-memorised"),
    );
    expect(planRows).toHaveLength(3);
    for (const row of planRows) expect(row.press).toBeUndefined();
    pressRow(tree, manageLabel(platform));
    pressLink(tree, "Contact us about Enterprise");
    expect(calls).toEqual(["manage", "contact"]);
    expect(said_).toContain(changePlanNote(platform));
    expect(manageLabel(platform)).toBe(
      platform === "ios" ? "Manage in the App Store" : "Manage in Google Play",
    );
  }
  // Until the Space's plan is known nothing is marked, and no plan is called current.
  useThemeKind("ios");
  const unknown = changePlanView({ current: null, mode: { kind: "loading" } });
  expect(ticked(unknown.tree, "ios")).toHaveLength(0);
  expect(said(unknown.tree)).not.toContain("Current plan");
  // And nothing is offered or said about changing it.
  expect(said(unknown.tree)).not.toContain("Upgrade");
  expect(said(unknown.tree)).not.toContain("Manage in");
});

test("every other plan offers Upgrade or Downgrade by its size, an upgrade starting now and a downgrade at the renewal, and each press names the plan", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { calls, tree } = changePlanView();
    const labels = formRows(tree).map((row) => row.label);
    // Team is the current plan: Personal is below it, Company above.
    expect(labels).toContain("Downgrade to Personal, Starts Nov 3");
    expect(labels).toContain("Upgrade to Company, Starts now");
    expect(
      labels.filter((label) => /^(Up|Down)grade/.test(label)),
    ).toHaveLength(2);
    pressRow(tree, "Upgrade to Company, Starts now");
    pressRow(tree, "Downgrade to Personal, Starts Nov 3");
    expect(calls).toEqual(["change:company", "change:personal"]);
  }
  // The smallest plan can only go up, the largest only down.
  useThemeKind("ios");
  const smallest = formRows(changePlanView({ current: "personal" }).tree).map(
    (row) => row.label,
  );
  expect(smallest).toContain("Upgrade to Team, Starts now");
  expect(smallest).toContain("Upgrade to Company, Starts now");
  expect(smallest.some((label) => label.startsWith("Downgrade"))).toBe(false);
  const largest = formRows(changePlanView({ current: "company" }).tree).map(
    (row) => row.label,
  );
  expect(largest.some((label) => label.startsWith("Upgrade"))).toBe(false);
  expect(largest).toContain("Downgrade to Team, Starts Nov 3");
  expect(largest).toContain("Downgrade to Personal, Starts Nov 3");
});

test("a downgrade waiting for the renewal shows on the plan it goes to and on the plan the Space has, and that plan offers no second downgrade", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { tree } = changePlanView({}, { pending: "personal" });
    const said_ = said(tree);
    expect(said_).toContain("Personal · Starts Nov 3");
    expect(said_).toContain("Changes to Personal on Nov 3.");
    expect(said_).toContain("Team · Current plan");
    const labels = formRows(tree).map((row) => row.label);
    expect(labels.some((label) => label.startsWith("Downgrade"))).toBe(false);
    // Upgrading from here is still possible.
    expect(labels).toContain("Upgrade to Company, Starts now");
  }
  // Without a pending plan the title is the plan's name alone.
  useThemeKind("ios");
  expect(said(changePlanView().tree)).not.toContain("Starts Nov 3\n");
});

test("while a change runs its rows are disabled with a spinner, and what the last change came to shows under the plans", () => {
  useThemeKind("ios");
  const busy = changePlanView({}, { busy: true });
  const rows = formRows(busy.tree).filter((row) =>
    /^(Up|Down)grade/.test(row.label),
  );
  expect(rows.length).toBeGreaterThan(0);
  for (const row of rows) expect(row.disabled).toBe(true);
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
      const { tree } = changePlanView({ mode: { kind: "fixed", reason } });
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
