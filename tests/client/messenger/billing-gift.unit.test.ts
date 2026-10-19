import { STRONG_WEIGHT } from "../../../packages/client/messenger/src/ui/theme/scale";
import { afterEach, expect, spyOn, test } from "bun:test";
import "./ui.support";
import { call, primary, waitFor } from "./space-native.support";
import { feature } from "./chats.support";
import {
  decorations,
  draw,
  env,
  everyNode,
  mount,
  nodes,
  styleOf,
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
  giftLabel,
  giftNotice,
  showsNotice,
} from "../../../packages/client/messenger/src/features/groups/gift";
import { spaceGift } from "../../../packages/client/messenger/src/features/sync/usage-status";

// The import gift after a new Space's purchase (BP-05, C134), one page for
// every Space (C137): the count as a large number over "credits", the owner's
// notice in the paragraphs the owner marked, no heading, and what each state
// of reading the gift shows. The view is render-only; the screen's hooks feed
// it.

const GiftView = await feature(
  "groups/components/flow/GiftView.tsx",
  "GiftView",
);
const KINDS: ThemeKind[] = ["ios", "android"];

// Hooks are loaded after the mocks are in place, like components.
const useAnnounceGift = (await feature(
  "groups/hooks/useAnnounceGift.ts",
  "useAnnounceGift",
)) as unknown as (
  credits: number,
  shown: number,
  announcer: r<{ announceForAccessibility: (words: string) => void }>,
) => void;
const useCountUp = (await feature(
  "groups/hooks/useCountUp.ts",
  "useCountUp",
)) as unknown as (total: number) => number;

/** The owner's notice, word for word, as it reads for the Personal plan's gift. */
const OWNER_NOTICE =
  "Memorising your account counts against your monthly usage. As a welcome gift, here's 10,000 extra credits to get you up and going with all of your historical messages. Your messages are processed only to make memories, then discarded. Allowing telephone.computer to memorise your account lets it deliver you accurate answers from your friends or clients.";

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

/** The owner's notice in the paragraphs the owner marked ("...usage. / As a... ...historical messages. / Your..."). */
const OWNER_PARAGRAPHS = [
  "Memorising your account counts against your monthly usage.",
  "As a welcome gift, here's 10,000 extra credits to get you up and going with all of your historical messages.",
  "Your messages are processed only to make memories, then discarded. Allowing telephone.computer to memorise your account lets it deliver you accurate answers from your friends or clients.",
];

test("the owner's notice is word for word, split where the owner marked, and its count follows the seats", () => {
  expect(giftNotice(10_000)).toEqual(OWNER_PARAGRAPHS);
  expect(giftNotice(10_000).join(" ")).toBe(OWNER_NOTICE);
  const team = giftNotice(100_000).join(" ");
  expect(team).toContain("here's 100,000 extra credits");
  // Only the count differs.
  expect(team.replace("100,000", "10,000")).toBe(OWNER_NOTICE);
  expect(giftNotice(1_000_000)[1]).toContain("1,000,000 extra credits");
  expect(creditsText(10_000)).toBe("10,000");
  expect(giftLabel(100_000)).toBe("100,000 credits");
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

test("every new Space, the first or a later one, shows the same page: the count as the large number over credits, no heading, the notice in three paragraphs, and Got it", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { calls, tree } = giftView();
    // The amount is the page's large number, with "credits" under it.
    const count = nodes(tree, "View").find(
      (node) => node.props.accessibilityLabel === giftLabel(10_000),
    )!;
    const [number, caption] = nodes(count, "Text");
    expect(text(number)).toBe("10,000");
    // The display style (`62afa515`): on Android M3's displaySmall, larger than the 28 sp titles.
    expect(styleOf(number!).fontSize).toBe(env.theme.type.display.fontSize);
    expect(env.theme.type.display.fontSize).toBeGreaterThanOrEqual(
      env.theme.type.largeTitle.fontSize,
    );
    expect(text(caption)).toBe("credits");
    // No heading, and the notice in its three paragraphs, each its own block.
    expect(paragraphs(tree)).not.toContain("Your Space comes with a gift");
    expect(
      nodes(tree, "Text").filter(
        (node) => node.props.accessibilityRole === "header",
      ),
    ).toHaveLength(0);
    expect(paragraphs(tree).slice(-3)).toEqual(OWNER_PARAGRAPHS);
    // The first sentence leads in bold in the primary label; the rest stay quiet (DR-17, `eaed8e51`).
    const words = nodes(tree, "Text").slice(-3);
    const weights = words.map((node) => styleOf(node).fontWeight);
    expect(weights[0]).toBe(STRONG_WEIGHT);
    expect(weights.slice(1)).not.toContain(STRONG_WEIGHT);
    expect(words.map((node) => styleOf(node).color)).toEqual([
      env.theme.tokens.foreground,
      env.theme.tokens.mutedForeground,
      env.theme.tokens.mutedForeground,
    ]);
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
    gift: { kind: "gift", credits: 100_000 },
    shown: 100_000,
  });
  expect(paragraphs(tree)).toContain(giftNotice(100_000)[1]!);
  expect(paragraphs(tree)).toContain("100,000");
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
  const failed = giftView({ gift: { kind: "failed" } });
  expect(paragraphs(failed.tree)).toContain("Your Space is ready.");
  expect(paragraphs(failed.tree).join(" ")).toContain(
    "We could not read your gift just now",
  );
  // No count to name, so no notice (it stays for the next time), and no heading either.
  expect(paragraphs(failed.tree)).not.toContain(OWNER_PARAGRAPHS[0]);
  expect(primary(failed.tree).props).toMatchObject({
    accessibilityLabel: "Got it",
    disabled: false,
  });
  const none = giftView({ gift: { kind: "none" } });
  expect(paragraphs(none.tree)).toContain("Your Space is ready.");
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

test("the count is no live region, so a screen reader is never read the numbers on the way", () => {
  useThemeKind("ios");
  const tree = giftView({ shown: 4_200 }).tree;
  expect(
    everyNode(tree).every(
      (node) =>
        node.props.accessibilityLiveRegion === undefined ||
        node.props.accessibilityLiveRegion === "none",
    ),
  ).toBe(true);
  const count = nodes(tree, "View").find(
    (node) => node.props.accessibilityLabel === giftLabel(10_000),
  );
  expect(count?.props.accessibilityLiveRegion).toBe("none");
});

/** A screen with the gift's announcement, and what the screen reader was told. */
function announcing(credits: number, shown: number) {
  const spoken: string[] = [];
  const announcer = {
    announceForAccessibility: (words: string) => spoken.push(words),
  };
  const view = mount(
    (props) => {
      useAnnounceGift(
        props.credits as number,
        props.shown as number,
        announcer,
      );
      return null;
    },
    { credits, shown },
  );
  view.flush();
  return {
    spoken,
    show(next: number) {
      view.update({ credits, shown: next });
      view.flush();
    },
  };
}

test("the final total is announced once, when the count reaches it, and never on the way or while the gift is read", () => {
  const rising = announcing(10_000, 0);
  expect(rising.spoken).toEqual([]);
  rising.show(4_200);
  rising.show(9_999);
  expect(rising.spoken).toEqual([]);
  rising.show(10_000);
  expect(rising.spoken).toEqual(["10,000 credits"]);
  // Drawing again with the same total says nothing more.
  rising.show(10_000);
  expect(rising.spoken).toHaveLength(1);
  // While the gift is being read there is no total to say.
  expect(announcing(0, 0).spoken).toEqual([]);
  // A Team Space's total is its own.
  expect(announcing(100_000, 100_000).spoken).toEqual(["100,000 credits"]);
});

afterEach(() => {
  env.native.reduceMotion = false;
  Reflect.deleteProperty(globalThis, "requestAnimationFrame");
  Reflect.deleteProperty(globalThis, "cancelAnimationFrame");
});

/** A count-up, mounted: what it shows, after the settings were read. */
async function counting(total: number) {
  const seen: number[] = [];
  const view = mount(
    (props) => {
      seen.push(useCountUp(props.total as number));
      return null;
    },
    { total },
  );
  view.flush();
  await new Promise((resolve) => setTimeout(resolve, 0));
  view.flush();
  return { view, shown: () => seen.at(-1) };
}

test("with Reduce Motion the count is the gift at once, with no frame asked for", async () => {
  env.native.reduceMotion = true;
  const frames: unknown[] = [];
  Object.assign(globalThis, {
    requestAnimationFrame: (frame: unknown) => frames.push(frame),
    cancelAnimationFrame: () => undefined,
  });
  const run = await counting(10_000);
  expect(run.shown()).toBe(10_000);
  expect(frames).toEqual([]);
});

test("otherwise the count rises one frame at a time to the gift and stops, and leaving the screen cancels the frame it waits for", async () => {
  const now = spyOn(Date, "now");
  now.mockReturnValue(1_000);
  const frames = new Map<number, () => void>();
  const cancelled: number[] = [];
  let next = 0;
  Object.assign(globalThis, {
    requestAnimationFrame: (frame: () => void) => {
      frames.set(++next, frame);
      return next;
    },
    cancelAnimationFrame: (id: number) => {
      cancelled.push(id);
      frames.delete(id);
    },
  });
  const run = await counting(10_000);
  expect(run.shown()).toBe(0);
  expect(frames.size).toBe(1);
  // Half way through the time it is more than half the gift; the frame asks for another.
  now.mockReturnValue(1_000 + 600);
  [...frames.values()][0]!();
  run.view.flush();
  expect(run.shown()).toBeGreaterThan(5_000);
  expect(run.shown()).toBeLessThan(10_000);
  expect(frames.size).toBe(2);
  // At the end it is the gift, and nothing more is asked for.
  now.mockReturnValue(1_000 + 1_300);
  [...frames.values()].at(-1)!();
  run.view.flush();
  expect(run.shown()).toBe(10_000);
  // Leaving the screen cancels the frame that is waiting, a second count's first.
  const second = await counting(10_000);
  const waiting = next;
  expect(frames.has(waiting)).toBe(true);
  second.view.unmount();
  expect(cancelled).toEqual([waiting]);
  now.mockRestore();
});
