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
  pressable,
  symbols,
  text,
  useThemeKind,
  type Node,
  type ThemeKind,
} from "./ui.support";
import { STORE_PLANS } from "@common/contracts/plans";
import { ICONS } from "../../../packages/client/messenger/src/ui/icons";
import {
  billingNote,
  changePlanNote,
  continueLabel,
  ENTERPRISE_OFFER,
  fixedPlanNote,
  manageLabel,
  offerFor,
  planDetails,
  planOffers,
  priceLine,
  restoreText,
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

/** The rows of the form: the bottom action's buttons are native buttons too, and are not rows of the list. */
function rowLabels(tree: unknown): string[] {
  return formRows(tree)
    .map((row) => row.label)
    .filter(
      (label) =>
        label !== "Restore purchase" &&
        !label.startsWith("Continue with ") &&
        label !== "Subscribe" &&
        label !== "Subscribing…" &&
        label !== "Try again",
    );
}

/** The marks on chosen rows: the check on iOS, a ticked checkbox on Android. */
function ticked(tree: unknown, kind: ThemeKind): Node[] {
  return kind.startsWith("ios")
    ? nodes(tree, "SwiftImage").filter(
        (node) => node.props.systemName === ICONS.check.ios,
      )
    : nodes(tree, "Checkbox").filter((node) => node.props.value === true);
}

test("the plans are the catalogue's: the app shows its seats, messages and support, and the store's price, and decides none of them", () => {
  expect(OFFERS.map((offer) => offer.id)).toEqual([
    "personal",
    "team",
    "company",
  ]);
  expect(OFFERS.map((offer) => offer.name)).toEqual([
    "Personal",
    "Team",
    "Company",
  ]);
  for (const offer of OFFERS) {
    expect(offer.seats).toBe(STORE_PLANS[offer.id].seats);
    expect(offer.monthlyMessages).toBe(STORE_PLANS[offer.id].monthlyMessages);
    expect(offer.support).toBe(STORE_PLANS[offer.id].support);
  }
  expect(OFFERS.map(planDetails)).toEqual([
    "1 seat · 50,000 AI-memorised messages a month",
    "10 seats · 1,000,000 AI-memorised messages a month · Priority support",
    "100 seats · 5,000,000 AI-memorised messages a month · On-call support",
  ]);
  expect(OFFERS.map(priceLine)).toEqual([
    "$20.00 / month",
    "$200.00 / month",
    "$999.99 / month",
  ]);
  // Until the store has given a price the row says so, never a made-up one.
  expect(priceLine(planOffers({})[0]!)).toBe("Price shown by the store");
  expect(planOffers({ team: "RM 900" })[1]!.price).toBe("RM 900");
  expect(continueLabel(offerFor(OFFERS, "team"))).toBe("Continue with Team");
  expect(() => offerFor([], "team")).toThrow("No plan team");
  // No yearly plan: the stores sell months only.
  expect(JSON.stringify(OFFERS)).not.toMatch(/year/iu);
});

test("All Plans lists Personal, Team and Company with prices, seats, messages and support, then Enterprise, with no yearly choice", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { tree } = plansView();
    const said_ = said(tree);
    for (const line of [
      "Personal",
      "Team",
      "Company",
      "Enterprise",
      "$20.00 / month",
      "$200.00 / month",
      "$999.99 / month",
      "1 seat · 50,000 AI-memorised messages a month",
      "10 seats · 1,000,000 AI-memorised messages a month · Priority support",
      "100 seats · 5,000,000 AI-memorised messages a month · On-call support",
      "Contact us",
    ])
      expect(said_).toContain(line);
    expect(said_).not.toMatch(/yearly|billing period|\[PRICE\]|\[N\]/iu);
    expect(nodes(tree, "Picker")).toHaveLength(0);
    expect(nodes(tree, "SegmentedButtonRow")).toHaveLength(0);
    expect(rowLabels(tree)).toEqual([
      "Personal, chosen: $20.00 / month. 1 seat · 50,000 AI-memorised messages a month",
      "Team: $200.00 / month. 10 seats · 1,000,000 AI-memorised messages a month · Priority support",
      "Company: $999.99 / month. 100 seats · 5,000,000 AI-memorised messages a month · On-call support",
      `Contact us, ${ENTERPRISE_OFFER.details}`,
      "Terms of Service",
      "Privacy Policy",
    ]);
    expect(decorations(tree)).toEqual([]);
  }
});

function plansView(extra: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const props = {
    plans: OFFERS,
    plan: "personal",
    onPlan: (plan: string) => calls.push(`plan ${plan}`),
    onContinue: () => calls.push("continue"),
    subscribing: false,
    stuck: null,
    canContinue: true,
    status: "",
    onRestore: () => calls.push("restore"),
    note: "",
    legal: null,
    onLegal: (page: string) => calls.push(`legal ${page}`),
    onContact: () => calls.push("contact"),
    ...extra,
  };
  return { calls, tree: draw(PlansView, props) };
}

test("one plan is chosen, shown by the platform's own mark, and tapping another takes the choice and changes the button", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { calls, tree } = plansView({ plan: "team" });
    expect(ticked(tree, kind)).toHaveLength(1);
    // Android marks every plan with a box that is ticked only on the chosen one; iOS draws nothing on the others.
    if (kind === "android") expect(nodes(tree, "Checkbox")).toHaveLength(3);
    expect(rowOf(tree, OFFER_LABELS.team.chosen)).toBeDefined();
    pressRow(tree, OFFER_LABELS.company.idle);
    expect(calls).toEqual(["plan company"]);
    expect(primary(tree).props.accessibilityLabel).toBe("Continue with Team");
    call(primary(tree));
    expect(calls.at(-1)).toBe("continue");
    expect(
      primary(plansView({ plan: "company" }).tree).props.accessibilityLabel,
    ).toBe("Continue with Company");
  }
});

const OFFER_LABELS = {
  team: {
    idle: `Team: $200.00 / month. ${planDetails(offerFor(OFFERS, "team"))}`,
    chosen: `Team, chosen: $200.00 / month. ${planDetails(offerFor(OFFERS, "team"))}`,
  },
  company: {
    idle: `Company: $999.99 / month. ${planDetails(offerFor(OFFERS, "company"))}`,
  },
};

test("Enterprise has no store product: its row is Contact us, which asks the way to reach us", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { calls, tree } = plansView();
    pressRow(tree, `Contact us, ${ENTERPRISE_OFFER.details}`);
    expect(calls).toEqual(["contact"]);
    // It is no plan to choose: Continue is never "Continue with Enterprise".
    expect(OFFERS.map((offer) => offer.id)).not.toContain("enterprise");
  }
});

test("Continue waits while creating or without an account, past its budget it says why and offers Try again, and Restore purchase sits above it", () => {
  useThemeKind("ios");
  const busy = plansView({ subscribing: true });
  expect(primary(busy.tree).props).toMatchObject({
    accessibilityLabel: "Subscribing…",
    disabled: true,
  });
  expect(said(busy.tree)).toContain("Creating your Space…");
  expect(nodes(busy.tree, "ProgressView").length).toBeGreaterThan(0);
  const stuck = plansView({
    stuck: "creation_timeout",
    subscribing: true,
    status: "Creating your Space is taking longer than it should.",
  });
  expect(said(stuck.tree)).not.toContain("Creating your Space…");
  expect(said(stuck.tree)).toContain(
    "Creating your Space is taking longer than it should.",
  );
  const retry = plansView({ stuck: "creation_timeout" });
  expect(primary(retry.tree).props).toMatchObject({
    accessibilityLabel: "Try again",
    disabled: false,
  });
  expect(primary(plansView({ canContinue: false }).tree).props.disabled).toBe(
    true,
  );
  const restored = plansView({ note: restoreText("ios") });
  expect(said(restored.tree)).toContain(
    "No earlier purchase found for this Apple Account.",
  );
  call(pressable(restored.tree, "Restore purchase"));
  expect(restored.calls).toEqual(["restore"]);
  expect(said(plansView({ status: "Sign in to use Spaces." }).tree)).toContain(
    "Sign in to use Spaces.",
  );
  // With nothing to say there is no status section at all.
  expect(rowLabels(plansView().tree)).toHaveLength(6);
});

test("Terms and Privacy are the last rows, and a legal link says its page is not published yet", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { calls, tree } = plansView();
    const labels = rowLabels(tree);
    expect(labels.slice(-2)).toEqual(["Terms of Service", "Privacy Policy"]);
    pressRow(tree, "Terms of Service");
    pressRow(tree, "Privacy Policy");
    expect(calls).toEqual(["legal terms", "legal privacy"]);
    expect(said(plansView({ legal: "terms" }).tree)).toContain(
      "The Terms of Service will be available at launch.",
    );
    expect(said(plansView({ legal: "privacy" }).tree)).toContain(
      "The Privacy Policy will be available at launch.",
    );
    expect(said(tree)).not.toContain("will be available at launch");
  }
});

function subscriptionView(extra: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const props = {
    name: "Family",
    icon: null,
    chats: "3 chats",
    plan: offerFor(OFFERS, "personal"),
    onNotNow: () => calls.push("not now"),
    onPlans: () => calls.push("plans"),
    onSubscribe: () => calls.push("subscribe"),
    subscribing: false,
    stuck: null,
    canSubscribe: true,
    status: "",
    onRestore: () => calls.push("restore"),
    note: "",
    ...extra,
  };
  return { calls, tree: draw(SubscriptionView, props) };
}

test("Your Space: the header with its chosen icon, the Personal plan with the store's price, See all plans, Not now in the bar, and Subscribe", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { calls, tree } = subscriptionView({
      icon: { icon: "heart", tone: 2 },
    });
    const said_ = said(tree);
    expect(said_).toContain("Step 4 of 4");
    expect(said_).toContain("Family");
    expect(said_).toContain("Your new Space · 3 chats");
    expect(symbols(tree, "heart")).toHaveLength(1);
    for (const line of [
      "Personal",
      "$20.00 / month",
      "1 seat · 50,000 AI-memorised messages a month",
    ])
      expect(said_).toContain(line);
    expect(said_).not.toMatch(/\[PRICE\]|\[N\]|Shared memories across/u);
    expect(said_).toContain(
      "through the " +
        (kind === "android" ? "Google Play" : "App Store") +
        ". Cancel anytime.",
    );
    // Not now dismisses; it does not push All Plans, which only See all plans does.
    call(barButton(tree, "Not now"));
    pressRow(tree, "See all plans");
    call(pressable(tree, "Restore purchase"));
    expect(calls).toEqual(["not now", "plans", "restore"]);
    expect(primary(tree).props).toMatchObject({
      accessibilityLabel: "Subscribe",
      disabled: false,
    });
    call(primary(tree));
    expect(calls.at(-1)).toBe("subscribe");
    expect(billingNote(kind === "android" ? "android" : "ios")).toContain(
      kind === "android" ? "Google Play" : "App Store",
    );
    expect(decorations(tree)).toEqual([]);
  }
  // With no icon chosen the first letter of the name is drawn.
  useThemeKind("ios");
  expect(
    nodes(subscriptionView().tree, "Text").some((node) => text(node) === "F"),
  ).toBe(true);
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
  const retrying = subscriptionView({
    stuck: "creation_timeout",
    subscribing: true,
  });
  expect(primary(retrying.tree).props.accessibilityLabel).toBe("Subscribing…");
  const missing = subscriptionView({
    canSubscribe: false,
    status: "Sign in to use Spaces.",
  });
  expect(primary(missing.tree).props.disabled).toBe(true);
  expect(said(missing.tree)).toContain("Sign in to use Spaces.");
  expect(said(subscriptionView({ note: restoreText("ios") }).tree)).toContain(
    "No earlier purchase found for this Apple Account.",
  );
  useThemeKind("android");
  expect(
    said(subscriptionView({ note: restoreText("android") }).tree),
  ).toContain("Google Account");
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
    pressRow(tree, `Contact us, ${ENTERPRISE_OFFER.details}`);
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

test("a Space that was made goes on to the import gift, and carries whether the owner has codes or a link to send afterwards", () => {
  const plain = created();
  plain.handlers.onSuccess({
    kind: "created",
    groupId: "group-1",
    invitations: [],
    link: null,
  });
  expect(plain.seen.gifts).toEqual([{ groupId: "group-1", share: false }]);
  expect(plain.seen.status).toEqual([""]);
  const invited = created();
  invited.handlers.onSuccess({
    kind: "created",
    groupId: "group-2",
    invitations: [{ email: "mei@example.com", token: "code" }],
    link: null,
  });
  expect(invited.seen.gifts).toEqual([{ groupId: "group-2", share: true }]);
  const linked = created();
  linked.handlers.onSuccess({
    kind: "created",
    groupId: "group-3",
    invitations: [],
    link: {
      groupId: "group-3",
      linkId: "link-1",
      token: "token",
      expiresAt: 1,
      maxUses: 50,
    },
  });
  expect(linked.seen.gifts).toEqual([{ groupId: "group-3", share: true }]);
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
