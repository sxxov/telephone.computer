import { expect, test } from "bun:test";
import "./ui.support";
import { call, primary, waitFor } from "./space-native.support";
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
import { IMPORT_GIFT_PER_SEAT } from "@common/contracts/limits";
import { STORE_PLANS } from "@common/contracts/plans";
import type { SpaceUsage } from "@common/contracts/http/usage";
import {
  countAt,
  creditsText,
  firstRunNotice,
  giftBody,
  giftLabel,
  showsNotice,
} from "../../../packages/client/messenger/src/features/groups/gift";
import { spaceGift } from "../../../packages/client/messenger/src/features/sync/usage-status";

// The import gift after a new Space's purchase (BP-05, C134): the count and
// its words, the owner's first-run notice, and what each state of reading the
// gift shows. The view is render-only; the screen's hooks feed it.

const GiftView = await feature(
  "groups/components/flow/GiftView.tsx",
  "GiftView",
);
const KINDS: ThemeKind[] = ["ios", "android"];

/** The owner's notice, word for word, as it reads for the Personal plan's gift. */
const OWNER_NOTICE =
  "Memorising your account counts against your monthly usage. As a welcome gift, here's 10,000 extra credits to get you up and going with all of your historical messages. Your messages themselves always stay on your phone. Allowing telephone.computer to memorise your account lets it deliver you accurate answers from your friends or clients.";

function usage(gift: number): SpaceUsage {
  return {
    kind: "usage",
    resetsAt: "2026-11-03T00:00:00.000Z",
    quota: 50_000,
    quotaLeft: 50_000,
    liveUsed: 0,
    historyUsed: 0,
    giftTotal: gift,
    giftLeft: gift,
    historyLimit: 25_000,
    continued: false,
    canContinue: true,
    historyState: "running",
  };
}

function giftView(extra: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const props = {
    gift: { kind: "gift", credits: 10_000 },
    shown: 10_000,
    firstRun: false,
    onContinue: () => calls.push("continue"),
    ...extra,
  };
  return { calls, tree: draw(GiftView, props) };
}

/** Each paragraph of text the page draws, in order. */
const paragraphs = (tree: unknown) =>
  nodes(tree, "Text").map((node: r<Node>) => text(node));

test("the gift is 10,000 credits for each seat, read from the Space's own usage and never worked out by the app", () => {
  expect(IMPORT_GIFT_PER_SEAT).toBe(10_000);
  // The count is whatever the entitlement's seats gave: the usage's own gift total.
  for (const plan of ["personal", "team", "company"] as const)
    expect(
      spaceGift(usage(STORE_PLANS[plan].seats * IMPORT_GIFT_PER_SEAT), false),
    ).toEqual({
      kind: "gift",
      credits: STORE_PLANS[plan].seats * IMPORT_GIFT_PER_SEAT,
    });
  expect(spaceGift(usage(10_000), true)).toEqual({
    kind: "gift",
    credits: 10_000,
  });
  expect(spaceGift(undefined, false)).toEqual({ kind: "reading" });
  expect(spaceGift(undefined, true)).toEqual({ kind: "failed" });
  // A Space that was given none (an operator's) has no gift to show.
  expect(spaceGift(usage(0), false)).toEqual({ kind: "none" });
});

test("the owner's notice is word for word, and its count follows the seats", () => {
  expect(firstRunNotice(10_000)).toBe(OWNER_NOTICE);
  const team = firstRunNotice(100_000);
  expect(team).toContain("here's 100,000 extra credits");
  // Only the count differs.
  expect(team.replace("100,000", "10,000")).toBe(OWNER_NOTICE);
  expect(firstRunNotice(1_000_000)).toContain("1,000,000 extra credits");
  expect(creditsText(10_000)).toBe("10,000");
  expect(giftLabel(100_000)).toBe("100,000 credits to memorise your history");
});

/** How long the count takes to rise: a second and a fifth. */
const COUNT_UP_MS = 1200;

test("the count rises from nothing to the gift in whole credits, quickly at first, and is the gift at the end", () => {
  expect(countAt(-5, 10_000)).toBe(0);
  expect(countAt(0, 10_000)).toBe(0);
  expect(countAt(COUNT_UP_MS, 10_000)).toBe(10_000);
  expect(countAt(COUNT_UP_MS * 3, 10_000)).toBe(10_000);
  let last = 0;
  for (let at = 0; at <= COUNT_UP_MS; at += 50) {
    const now = countAt(at, 100_000);
    expect(Number.isInteger(now)).toBe(true);
    expect(now).toBeGreaterThanOrEqual(last);
    expect(now).toBeLessThanOrEqual(100_000);
    last = now;
  }
  // Ease-out: more than half the way in the first half of the time.
  expect(countAt(COUNT_UP_MS / 2, 10_000)).toBeGreaterThan(5_000);
  expect(countAt(COUNT_UP_MS / 2, 0)).toBe(0);
});

test("after a first Space's purchase in the first run the page carries the owner's notice and a Got it button", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { calls, tree } = giftView({ firstRun: true });
    expect(paragraphs(tree)).toContain(OWNER_NOTICE);
    // The notice replaces the short words, so the gift is not said twice.
    expect(paragraphs(tree)).not.toContain(giftBody());
    expect(primary(tree).props).toMatchObject({
      accessibilityLabel: "Got it",
      disabled: false,
    });
    call(primary(tree));
    expect(calls).toEqual(["continue"]);
    expect(decorations(tree)).toEqual([]);
  }
});

test("a Team Space's notice says 100,000, and the count shown is the gift", () => {
  useThemeKind("ios");
  const { tree } = giftView({
    firstRun: true,
    gift: { kind: "gift", credits: 100_000 },
    shown: 100_000,
  });
  expect(paragraphs(tree)).toContain(firstRunNotice(100_000));
  expect(paragraphs(tree)).toContain("100,000");
});

test("any other new Space shows the gift in short, with Continue and no notice", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { calls, tree } = giftView();
    expect(paragraphs(tree)).toContain(giftBody());
    expect(giftBody()).toContain("10,000 credits for each seat");
    expect(giftBody()).toContain("always stay on your phone");
    expect(paragraphs(tree).join(" ")).not.toContain("monthly usage. As a");
    expect(paragraphs(tree)).toContain("Your Space comes with a gift");
    expect(primary(tree).props.accessibilityLabel).toBe("Continue");
    call(primary(tree));
    expect(calls).toEqual(["continue"]);
  }
});

test("the page has no way back to the steps behind it: the Space is made, and the button is the way on", () => {
  useThemeKind("ios");
  const [screen] = nodes(giftView().tree, "Stack.Screen");
  expect(screen?.props.options).toEqual({
    headerBackVisible: false,
    gestureEnabled: false,
  });
});

test("the count is drawn as it rises, and a screen reader hears the whole gift at once", () => {
  useThemeKind("ios");
  const rising = giftView({ shown: 4_200 });
  expect(paragraphs(rising.tree)).toContain("4,200");
  expect(paragraphs(rising.tree)).not.toContain("10,000");
  const counted = nodes(rising.tree, "View").find(
    (node) => node.props.accessibilityLabel === giftLabel(10_000),
  );
  expect(counted?.props.accessible).toBe(true);
  // The picture is decoration: a gift, a memory and a check, with no words.
  expect(symbols(rising.tree, "gift")).toHaveLength(1);
  expect(symbols(rising.tree, "memory")).toHaveLength(1);
  const hidden = nodes(rising.tree, "View").filter(
    (node) => node.props.accessibilityElementsHidden === true,
  );
  expect(hidden.length).toBeGreaterThan(0);
});

test("while the gift is read there is a spinner and no way on, and when it cannot be read or there is none the page says only that the Space is ready", () => {
  useThemeKind("ios");
  const reading = giftView({ gift: { kind: "reading" }, shown: 0 });
  expect(waitFor(reading.tree, "Reading your gift…")).toHaveLength(1);
  expect(primary(reading.tree).props.disabled).toBe(true);
  expect(paragraphs(reading.tree)).not.toContain("0");
  const failed = giftView({ gift: { kind: "failed" }, firstRun: true });
  expect(paragraphs(failed.tree)).toContain("Your Space is ready");
  expect(paragraphs(failed.tree).join(" ")).toContain(
    "We could not read your gift just now",
  );
  // No count to name, so no notice: Continue, and the notice stays for the next time.
  expect(paragraphs(failed.tree)).not.toContain(OWNER_NOTICE);
  expect(primary(failed.tree).props).toMatchObject({
    accessibilityLabel: "Continue",
    disabled: false,
  });
  const none = giftView({ gift: { kind: "none" } });
  expect(paragraphs(none.tree)).toContain("Your Space is ready");
  expect(paragraphs(none.tree).join(" ")).toContain("Settings");
  expect(paragraphs(none.tree).join(" ")).not.toContain("credits");
});

test("only the first Space of the first run, with its gift known, shows the notice and marks it seen", () => {
  const gift = { kind: "gift", credits: 10_000 } as const;
  expect(showsNotice(true, gift)).toBe(true);
  expect(showsNotice(false, gift)).toBe(false);
  for (const unknown of [
    { kind: "reading" },
    { kind: "failed" },
    { kind: "none" },
  ] as const)
    expect(showsNotice(true, unknown)).toBe(false);
});
