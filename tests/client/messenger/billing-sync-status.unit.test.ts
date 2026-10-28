import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import "./ui.support";
import {
  buttonOff,
  call,
  formRows,
  pressButton,
  pressRow,
  rowOf,
  said,
} from "./space-native.support";
import { feature } from "./chats.support";
import { placeholderLabels } from "./form-rows.support";
import {
  draw,
  env,
  modifiersOf,
  nodes,
  pressable,
  symbols,
  text,
  useThemeKind,
  type Node,
  type ThemeKind,
} from "./ui.support";
import { iosStyleOf } from "./ui-kit.support";
import type { SpaceUsage } from "@common/contracts/http/usage";
import type { ReadSyncStatusResponse } from "@common/contracts/native/sync";
import {
  deviceSync,
  usageStatus,
  type UsageStatus,
} from "../../../packages/client/messenger/src/features/sync/usage-status";
import {
  historyBanner,
  syncRow,
} from "../../../packages/client/messenger/src/features/sync/usage-text";
import {
  overPlanText,
  seatsBanner,
} from "../../../packages/client/messenger/src/features/groups/seats";
import { spaceSubtitle } from "../../../packages/client/messenger/src/features/account/settings-text";

// What a Space says of its sync and its seats (BP-05, C134): the five states in
// Settings with Resume and Upgrade, the banner when history pauses itself on
// the Space and on its Chats tab, and the seats banner after a downgrade. The
// views are render-only; the sections' hooks feed them.

const SpaceSyncView = await feature(
  "groups/components/space/SpaceSyncView.tsx",
  "SpaceSyncView",
);
const SpaceBannersView = await feature(
  "groups/components/space/SpaceBannersView.tsx",
  "SpaceBannersView",
);
const HistoryNotice = await feature(
  "sync/components/HistoryNotice.tsx",
  "HistoryNotice",
);
const InviteSections = await feature(
  "groups/components/invite/InviteSections.tsx",
  "InviteSections",
);

const KINDS: ThemeKind[] = ["ios", "android"];
const noop = () => undefined;

function usage(overrides: r<Partial<SpaceUsage>> = {}): SpaceUsage {
  return {
    kind: "usage",
    resetsAt: "2026-11-03T00:00:00.000Z",
    quota: 50_000,
    quotaLeft: 12_300,
    liveUsed: 2_700,
    historyUsed: 35_000,
    giftTotal: 10_000,
    giftLeft: 0,
    historyLimit: 25_000,
    continued: false,
    canContinue: true,
    historyState: "running",
    ...overrides,
  };
}

function device(
  overrides: r<Partial<ReadSyncStatusResponse>> = {},
): ReturnType<typeof deviceSync> {
  return deviceSync([
    {
      state: "running",
      queued: 0,
      historyRuns: 0,
      failed: 0,
      synced: 0,
      locksHeld: 0,
      waitingForLock: 0,
      working: 0,
      notEntitled: 0,
      quotaExhausted: 0,
      historyPaused: 0,
      lastSyncedAt: null,
      lastError: null,
      ...overrides,
    },
  ]);
}

/** The status of the Space in each of the five states, from the usage and the phone as the model reads them. */
const STATES = {
  up_to_date: usageStatus(usage(), device())!,
  analysing: usageStatus(usage(), device({ working: 3 }))!,
  auto_paused: usageStatus(
    usage({ historyState: "auto_paused", quotaLeft: 30_000 }),
    device({ historyPaused: 3 }),
  )!,
  manually_paused: usageStatus(
    usage({ historyState: "manual_paused", quotaLeft: 30_000 }),
    device({ historyPaused: 1 }),
  )!,
  exhausted: usageStatus(
    usage({ historyState: "exhausted", quotaLeft: 0 }),
    device({ quotaExhausted: 2 }),
  )!,
} satisfies Record<UsageStatus["state"], UsageStatus>;

/** Each state's row as the owner reads it. */
function ownerRows() {
  return Object.fromEntries(
    Object.entries(STATES).map(([state, status]) => [
      state,
      syncRow(status, true, "UTC"),
    ]),
  );
}

test("each of the five states says its own words, with the month's figures under it", () => {
  expect(
    Object.fromEntries(
      Object.entries(ownerRows()).map(([state, row]) => [state, row.title]),
    ),
  ).toEqual({
    up_to_date: "Up to date",
    analysing: "Analysing latest messages",
    auto_paused: "Automatically paused to save usage",
    manually_paused: "Manually paused",
    exhausted: "Stopped for insufficient monthly usage",
  });
  const rows = ownerRows();
  // The month's use is the plan row's line on the Space's screen, so it is said once (AD0-66).
  expect(rows.up_to_date!.subtitle).toBe("Monthly quota resets Nov 3");
  expect(rows.analysing!.subtitle).toBe(rows.up_to_date!.subtitle);
  expect(rows.auto_paused!.subtitle).toBe(
    "History used 35,000 messages. 30,000 of 50,000 are left this month. 3 chats waiting.",
  );
  expect(rows.manually_paused!.subtitle).toBe(
    "You paused history. 30,000 of 50,000 are left this month. 1 chat waiting.",
  );
  expect(rows.exhausted!.subtitle).toBe(
    "All 50,000 messages are used. Memorising starts again on Nov 3. 2 chats waiting.",
  );
});

test("with the month's quota used while the gift keeps history going, the status says live messages are paused, not up to date", () => {
  // The owner's answer, 2026-10-19: live messages are refused once the quota is used, even with gift left.
  const importing = usageStatus(
    usage({ quotaLeft: 0, giftLeft: 4_000 }),
    device({ working: 2, quotaExhausted: 1 }),
  )!;
  expect(importing).toMatchObject({
    state: "analysing",
    livePaused: true,
    upgrade: true,
  });
  const row = syncRow(importing, true, "UTC");
  expect(row).toMatchObject({
    title: "Live messages paused",
    icon: "pause",
    livePaused: true,
    upgrade: true,
  });
  expect(row.subtitle).toBe(
    "Monthly quota used · Resets Nov 3. History is still importing with your gift. 1 chat waiting.",
  );
  const done = syncRow(
    usageStatus(usage({ quotaLeft: 0, giftLeft: 4_000 }), device())!,
    false,
    "UTC",
  );
  expect(done.title).toBe("Live messages paused");
  expect(done.subtitle).toBe(
    "Monthly quota used · Resets Nov 3. History is up to date. Ask the Space's owner to upgrade.",
  );
  expect(done.upgrade).toBe(false);
  // A paused history with the quota used says live messages wait for the reset too.
  const paused = syncRow(
    usageStatus(
      usage({ historyState: "manual_paused", quotaLeft: 0, giftLeft: 10 }),
      device(),
    )!,
    true,
    "UTC",
  );
  expect(paused.title).toBe("Manually paused");
  expect(paused.subtitle).toBe(
    "You paused history. Live messages are paused until Nov 3: the monthly quota is used.",
  );
  // With quota left nothing is paused for live messages.
  expect(STATES.up_to_date.livePaused).toBe(false);
  expect(syncRow(STATES.up_to_date, true, "UTC").title).toBe("Up to date");
});

test("Resume is offered for a paused history and Upgrade for an exhausted month, and only the owner can upgrade", () => {
  const rows = ownerRows();
  // Resume continues a history the Space paused, or ends the person's own pause; nothing else is resumable.
  expect(
    Object.fromEntries(
      Object.entries(rows).map(([state, row]) => [state, row.resume]),
    ),
  ).toEqual({
    up_to_date: null,
    analysing: null,
    auto_paused: "continue",
    manually_paused: "resume",
    exhausted: null,
  });
  expect(
    Object.fromEntries(
      Object.entries(rows).map(([state, row]) => [state, row.upgrade]),
    ),
  ).toEqual({
    up_to_date: false,
    analysing: false,
    auto_paused: false,
    manually_paused: false,
    exhausted: true,
  });
  // Someone who may not continue the Space's pause is not offered Resume for it.
  const member = usageStatus(
    usage({ historyState: "auto_paused", canContinue: false }),
    device(),
  )!;
  expect(syncRow(member, false, "UTC").resume).toBeNull();
  // A member is told whom to ask instead of Upgrade.
  const other = syncRow(STATES.exhausted, false, "UTC");
  expect(other.upgrade).toBe(false);
  expect(other.subtitle).toContain("Ask the Space's owner to upgrade.");
  expect(rows.exhausted!.subtitle).not.toContain("Ask the Space");
});

function group(extra: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const props = {
    row: syncRow(STATES.auto_paused, true, "UTC"),
    failed: false,
    onRetry: () => calls.push("retry"),
    resuming: false,
    onResume: () => calls.push("resume"),
    onUpgrade: () => calls.push("upgrade"),
    failure: "",
    ...extra,
  };
  return { calls, tree: draw(SpaceSyncView, props) };
}

test("the Space shows its sync status: its state, the figures, and Resume that continues a paused history", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { calls, tree } = group();
    const said_ = said(tree);
    expect(said_).toContain("Sync status");
    expect(said_).not.toContain("Sync status ·");
    expect(said_).toContain("Automatically paused to save usage");
    expect(said_).toContain("History used 35,000 messages.");
    expect(symbols(tree, "pause")).toHaveLength(1);
    pressRow(tree, "Resume");
    expect(calls).toEqual(["resume"]);
    // No Upgrade while the month has messages left.
    expect(formRows(tree).map((row) => row.label)).toEqual([
      expect.stringContaining("Automatically paused to save usage"),
      "Resume",
    ]);
  }
});

test("the group is there before the Space's usage is known: a placeholder row under its title, then the status in its place, or a way to try again", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const waiting = group({ row: null });
    expect(said(waiting.tree)).toContain("Sync status");
    expect(said(waiting.tree)).not.toContain("Up to date");
    // One placeholder row of the status row's shape: no "Reading" words in its place, no Resume or Upgrade.
    expect(said(waiting.tree)).not.toContain("Reading");
    expect(placeholderLabels(waiting.tree)).toEqual(["Loading sync status"]);
    expect(formRows(waiting.tree).map((row) => row.label)).not.toContain(
      "Resume",
    );
    const failed = group({ row: null, failed: true });
    expect(said(failed.tree)).toContain("Could not read sync status");
    pressButton(failed.tree, "Try again");
    expect(failed.calls).toEqual(["retry"]);
  }
});

test("a state with nothing to press has only its row, an exhausted month offers Upgrade, and a running Resume waits", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    for (const state of ["up_to_date", "analysing"] as const) {
      const { tree } = group({ row: syncRow(STATES[state], true, "UTC") });
      expect(formRows(tree)).toHaveLength(1);
      expect(said(tree)).toContain(
        state === "up_to_date" ? "Up to date" : "Analysing latest messages",
      );
    }
    const done = group({ row: syncRow(STATES.exhausted, true, "UTC") });
    expect(said(done.tree)).toContain("Stopped for insufficient monthly usage");
    expect(symbols(done.tree, "warning")).toHaveLength(1);
    pressRow(done.tree, "Upgrade");
    expect(done.calls).toEqual(["upgrade"]);
    expect(formRows(done.tree).map((row) => row.label)).not.toContain("Resume");
    const manual = group({
      row: syncRow(STATES.manually_paused, true, "UTC"),
      resuming: true,
    });
    expect(said(manual.tree)).toContain("Manually paused");
    expect(rowOf(manual.tree, "Resume").disabled).toBe(true);
    // A member sees the state and whom to ask, and no Upgrade.
    const member = group({ row: syncRow(STATES.exhausted, false, "UTC") });
    expect(formRows(member.tree).map((row) => row.label)).not.toContain(
      "Upgrade",
    );
    expect(said(member.tree)).toContain("Ask the Space's owner to upgrade.");
    // A call that failed says so under the group.
    expect(
      said(group({ failure: "Could not reach the server." }).tree),
    ).toContain("Could not reach the server.");
  }
});

test("the banner on the Space and its Chats tab appears only when history paused itself, with the figures and a choice for who may continue", () => {
  for (const state of [
    "up_to_date",
    "analysing",
    "manually_paused",
    "exhausted",
  ] as const)
    expect(historyBanner(STATES[state])).toBeNull();
  expect(historyBanner(null)).toBeNull();
  const owner = historyBanner(STATES.auto_paused)!;
  expect(owner.title).toBe("History paused to save usage");
  expect(owner.choice).toBe(true);
  expect(owner.body).toBe(
    "History has used 35,000 messages. 30,000 of this month's 50,000 are kept for new messages. Continue to let history use them too, or keep it paused.",
  );
  const member = historyBanner(
    usageStatus(
      usage({ historyState: "auto_paused", canContinue: false }),
      device(),
    ),
  )!;
  expect(member.choice).toBe(false);
  expect(member.body).toContain("35,000 messages");
  expect(member.body).toContain(
    "The Space's owner or an admin can let it continue.",
  );
  expect(member.body).not.toContain("Continue to let");
});

function banners(extra: r<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const props = {
    seats: null,
    onUpgrade: () => calls.push("upgrade"),
    history: null,
    historyBusy: null,
    onContinue: () => calls.push("continue"),
    onKeepPaused: () => calls.push("keep paused"),
    historyFailure: "",
    ...extra,
  };
  return { calls, tree: draw(SpaceBannersView, props) };
}

test("the Space screen shows the history banner with Continue and Keep paused, each doing its one thing and waiting while one runs", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const history = historyBanner(STATES.auto_paused);
    const { calls, tree } = banners({ history });
    const said_ = said(tree);
    expect(said_).toContain("History paused to save usage");
    expect(said_).toContain("30,000 of this month's 50,000");
    pressButton(tree, "Continue");
    pressButton(tree, "Keep paused");
    expect(calls).toEqual(["continue", "keep paused"]);
    expect(buttonOff(tree, "Continue")).toBe(false);
    // While Continue runs, both wait.
    const running = banners({ history, historyBusy: "continue" });
    expect(buttonOff(running.tree, "Continue")).toBe(true);
    expect(buttonOff(running.tree, "Keep paused")).toBe(true);
    expect(
      said(
        banners({ history, historyFailure: "Could not reach the server." })
          .tree,
      ),
    ).toContain("Could not reach the server.");
    // Anyone who cannot continue is told, with no buttons.
    const told = banners({ history: { ...history, choice: false } });
    expect(said(told.tree)).toContain("History paused to save usage");
    expect(() => pressButton(told.tree, "Continue")).toThrow();
    expect(() => pressButton(told.tree, "Keep paused")).toThrow();
  }
});

test("no banner draws nothing at all", () => {
  useThemeKind("ios");
  expect(formRows(banners().tree)).toEqual([]);
  expect(said(banners().tree).trim()).toBe("");
});

test("the seats banner states how many members are over, offers the owner Upgrade, and tells members that new members cannot join", () => {
  expect(overPlanText(1)).toBe("1 member over this plan");
  expect(overPlanText(3)).toBe("3 members over this plan");
  expect(seatsBanner({ role: "owner", overSeats: 3 })).toEqual({
    text: "3 members over this plan; remove members or upgrade",
    upgrade: true,
  });
  expect(seatsBanner({ role: "owner", overSeats: 1 })!.text).toBe(
    "1 member over this plan; remove members or upgrade",
  );
  // Within its seats there is no banner, for anyone; so is a server that predates the field.
  expect(seatsBanner({ role: "owner", overSeats: 0 })).toBeNull();
  expect(seatsBanner({ role: "owner" })).toBeNull();
  for (const role of ["admin", "member"] as const)
    expect(seatsBanner({ role, overSeats: 2 })).toEqual({
      text: "This Space has more members than its plan allows, so new members can't join.",
      upgrade: false,
    });
  for (const kind of KINDS) {
    useThemeKind(kind);
    const owner = banners({
      seats: seatsBanner({ role: "owner", overSeats: 2 }),
    });
    expect(said(owner.tree)).toContain(
      "2 members over this plan; remove members or upgrade",
    );
    expect(symbols(owner.tree, "warning")).toHaveLength(1);
    pressButton(owner.tree, "Upgrade");
    expect(owner.calls).toEqual(["upgrade"]);
    const member = banners({
      seats: seatsBanner({ role: "member", overSeats: 2 }),
    });
    expect(said(member.tree)).toContain("new members can't join");
    expect(() => pressButton(member.tree, "Upgrade")).toThrow();
    // Both banners at once are two callouts, the seats first.
    const both = said(
      banners({
        seats: seatsBanner({ role: "owner", overSeats: 2 }),
        history: historyBanner(STATES.auto_paused),
      }).tree,
    );
    expect(both.indexOf("2 members over this plan")).toBeLessThan(
      both.indexOf("History paused to save usage"),
    );
  }
});

test("the owner's Settings row for a Space over its seats says by how many, and nobody else's does", () => {
  const counted = { count: 12, more: false };
  expect(
    spaceSubtitle({ role: "owner", status: "active", overSeats: 2 }, counted),
  ).toBe("Owner · 12 members · 2 members over this plan");
  expect(
    spaceSubtitle({ role: "owner", status: "active", overSeats: 0 }, counted),
  ).toBe("Owner · 12 members");
  expect(spaceSubtitle({ role: "owner", status: "active" }, counted)).toBe(
    "Owner · 12 members",
  );
  expect(
    spaceSubtitle({ role: "member", status: "active", overSeats: 2 }, counted),
  ).toBe("Member · 12 members");
});

test("a Chats tab's banner has the figures and the same two buttons, and the person's pause or continue waits for its call", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const calls: string[] = [];
    const banner = historyBanner(STATES.auto_paused)!;
    const props = {
      banner,
      busy: null,
      onContinue: () => calls.push("continue"),
      onKeepPaused: () => calls.push("keep paused"),
      failure: "",
    };
    const tree = draw(HistoryNotice, props);
    const content = nodes(tree, "Text").map((node) => text(node));
    expect(content).toContain("History paused to save usage");
    expect(content.join(" ")).toContain("35,000 messages");
    call(pressable(tree, "Continue"));
    call(pressable(tree, "Keep paused"));
    expect(calls).toEqual(["continue", "keep paused"]);
    const running = draw(HistoryNotice, { ...props, busy: "pause" });
    expect(
      nodes(running, "Pressable").map((node) => node.props.accessibilityLabel),
    ).toEqual(expect.arrayContaining(["Continue", "Pausing…"]));
    expect(pressable(running, "Continue").props.disabled).toBe(true);
    // Someone who cannot continue only reads it.
    const read = draw(HistoryNotice, {
      ...props,
      banner: { ...banner, choice: false },
    });
    expect(nodes(read, "Pressable")).toHaveLength(0);
    const failed = draw(HistoryNotice, {
      ...props,
      failure: "Could not reach the server.",
    });
    expect(
      nodes(failed, "Text")
        .map((node) => text(node))
        .join(" "),
    ).toContain("Could not reach the server.");
    // The banner is the kit's callout: its words are one element, and a change of them is announced.
    expect(
      nodes(tree, "View").some(
        (node) =>
          node.props.accessible === true &&
          node.props.accessibilityLiveRegion === "polite" &&
          text(node).includes("History paused to save usage"),
      ),
    ).toBe(true);
  }
});

test("the Chats banner's actions are the callout's quiet buttons: plain glass on iOS (§0 R-3), never the prominent one, and Material text buttons on Android", () => {
  const banner = historyBanner(STATES.auto_paused)!;
  const props = {
    banner,
    busy: null,
    onContinue: noop,
    onKeepPaused: noop,
    failure: "",
  };
  useThemeKind("ios");
  env.system.os = "ios";
  const ios = draw(HistoryNotice, props);
  const buttons = nodes(ios, "SwiftButton");
  expect(buttons).toHaveLength(2);
  for (const button of buttons) expect(iosStyleOf(button)).toBe("quiet");
  useThemeKind("android");
  env.system.os = "android";
  const android = draw(HistoryNotice, props);
  const quiet = ["Continue", "Keep paused"].map(
    (label) => pressable(android, label).props.native as Node,
  );
  expect(quiet.map((node) => node.props.variant)).toEqual(["text", "text"]);
  expect(nodes(android, "FilledTonalButton")).toHaveLength(0);
  expect(nodes(android, "GlassView")).toHaveLength(0);
  env.system.os = "ios";
});

test("the seat limit's refusal offers the owner Upgrade on the invite page, and nobody else", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const page = (onUpgrade: (() => void) | null) =>
      draw(InviteSections, {
        addresses: [],
        onAdd: () => true,
        onRemove: noop,
        emailError: undefined,
        adding: false,
        footer: "",
        onShareLink: noop,
        linkBusy: false,
        status: "This Space has used all the seats on its plan.",
        onUpgrade,
      });
    const calls: string[] = [];
    const refused = page(() => calls.push("upgrade"));
    expect(said(refused)).toContain("used all the seats");
    pressButton(refused, "Upgrade");
    expect(calls).toEqual(["upgrade"]);
    expect(() => pressButton(page(null), "Upgrade")).toThrow();
  }
});

const source = (path: string) =>
  readFileSync(
    fileURLToPath(
      new URL(`../../../packages/client/messenger/${path}`, import.meta.url),
    ),
    "utf8",
  );

test("each screen that shows a status or a banner is wired where it belongs: the Space (not Settings, C137) and the Space's Chats tab, and Upgrade opens the Plans route", () => {
  const settings = source("src/features/account/screens/SettingsScreen.tsx");
  expect(settings).not.toContain("SyncStatus");
  const spaceScreen = source("src/features/groups/screens/SpaceScreen.tsx");
  expect(spaceScreen).toContain("<SpaceBannersSection group={group} />");
  expect(spaceScreen).toContain("<SpaceSyncSection group={group} />");
  // The Chats route draws a Space's history notice above its chats, which the screen asks for on a Space's view.
  expect(source("app/chats/index.tsx")).toContain("<SpaceHistoryNotice");
  const chats = source("src/features/chats/screens/ChatsScreen.tsx");
  expect(chats).toContain(
    'view.kind === "paid" ? props.spaceNotice(view.groupId)',
  );
  // Every Upgrade opens the Space's Plans route, which the root layout declares and a route file serves.
  for (const path of [
    "src/features/groups/components/space/SpaceSyncSection.tsx",
    "src/features/groups/components/space/SpaceBannersSection.tsx",
    "src/features/groups/components/space/SpaceStatusSection.tsx",
    "src/features/groups/hooks/useSpaceInvitePage.ts",
  ])
    expect(source(path)).toContain("changePlanHref(group.groupId)");
  expect(source("app/_layout.tsx")).toContain('<Stack.Screen name="plans"');
  expect(source("app/plans.tsx").trim()).toBe(
    'export { ChangePlanScreen as default } from "@/features/groups/screens/ChangePlanScreen";',
  );
});
