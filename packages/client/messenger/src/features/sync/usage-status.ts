import type { SpaceUsage } from "@common/contracts/http/usage";
import type { ReadSyncStatusResponse } from "@common/contracts/native/sync";

/**
 * What the phone's sync services say, summed over its connections: whether any runs, how many items are ready to
 * sync now, and how many chats wait on each kind of answer the API gave (BP-04, C134).
 */
type DeviceSync = {
  readonly running: boolean;
  readonly working: number;
  readonly historyPaused: number;
  readonly quotaExhausted: number;
  readonly notEntitled: number;
};

/** The device's sync, from each connection's status. */
export function deviceSync(
  statuses: readonly r<ReadSyncStatusResponse>[],
): DeviceSync {
  const sum = (count: (status: r<ReadSyncStatusResponse>) => number) =>
    statuses.reduce((total, status) => total + count(status), 0);
  return {
    running: statuses.some((status) => status.state === "running"),
    working: sum((status) => status.working),
    historyPaused: sum((status) => status.historyPaused),
    quotaExhausted: sum((status) => status.quotaExhausted),
    notEntitled: sum((status) => status.notEntitled),
  };
}

/** The Space's usage figures for the screens that draw them: the usage as the API sent it, content-free counts. */
type UsageFigures = {
  readonly quota: number;
  readonly quotaLeft: number;
  /** What history has used, the import gift's share included. */
  readonly historyUsed: number;
  /** What history may use before it pauses itself: the gift and its share of the quota (all of the rest once continued). */
  readonly historyBudget: number;
  readonly resetsAt: string;
};

/**
 * The five states a Space's sync shows (BP-04, C134): `up_to_date`, `analysing` latest messages, `auto_paused` to save
 * usage, `manually_paused`, and `exhausted` (stopped for insufficient monthly usage). `action` is what its Resume
 * button does, if it has one: `continue` lets history use the rest of the period (offered to the owner and admins),
 * `resume` ends the member's own pause; `upgrade` is offered when the period's messages ran out.
 */
export type UsageStatus = {
  readonly state:
    | "up_to_date"
    | "analysing"
    | "auto_paused"
    | "manually_paused"
    | "exhausted";
  readonly figures: UsageFigures;
  readonly action: "continue" | "resume" | null;
  readonly upgrade: boolean;
  /**
   * Live messages are refused: the period's quota is used (`quotaLeft` 0), though the import gift may still keep
   * the history going (C134; the owner's answer, 2026-10-19). Memorising new messages starts again at `resetsAt`
   * or with an upgrade. True in `exhausted` too, where history has stopped as well.
   */
  readonly livePaused: boolean;
  /** Chats on this phone whose history waits on a pause or on the Space's messages. */
  readonly waiting: number;
};

/**
 * One Space's status from its usage (the API, per Space) and the device's sync (the phone, for every Space): the
 * Space's own state wins when it holds history back, else the device says whether it is working. Null while the
 * usage is unknown.
 */
export function usageStatus(
  usage: r<SpaceUsage> | undefined,
  device: r<DeviceSync>,
): UsageStatus | null {
  if (usage === undefined) return null;
  const figures: UsageFigures = {
    quota: usage.quota,
    quotaLeft: usage.quotaLeft,
    historyUsed: usage.historyUsed,
    historyBudget: usage.giftTotal + usage.historyLimit,
    resetsAt: usage.resetsAt,
  };
  const waiting = device.historyPaused + device.quotaExhausted;
  // The API's live reservation takes from the quota alone, so live messages stop when it has nothing left.
  const livePaused = usage.quotaLeft <= 0;
  const held = (
    state: UsageStatus["state"],
    action: UsageStatus["action"],
  ): UsageStatus => ({
    state,
    figures,
    action,
    upgrade: livePaused,
    livePaused,
    waiting,
  });
  switch (usage.historyState) {
    case "exhausted":
      return held("exhausted", null);
    case "manual_paused":
      return held("manually_paused", "resume");
    case "auto_paused":
      return held("auto_paused", usage.canContinue ? "continue" : null);
    case "running":
      return held(
        device.running && device.working > 0 ? "analysing" : "up_to_date",
        null,
      );
  }
}

/**
 * What is known of a Space's import gift: its usage is being read, could not be read, the Space was given none
 * (an operator's Space, or one that existed before gifts), or the gift's credits.
 */
export type SpaceGift =
  | { readonly kind: "reading" }
  | { readonly kind: "failed" }
  | { readonly kind: "none" }
  | { readonly kind: "gift"; readonly credits: number };

/**
 * The import gift a Space was given (C134): `giftTotal` of its usage, which is 10,000 credits for each seat of the
 * plan the entitlement carries, so the app never works the count out itself. A usage that could not be read says so.
 */
export function spaceGift(
  usage: r<SpaceUsage> | undefined,
  failed: boolean,
): SpaceGift {
  if (usage !== undefined)
    return usage.giftTotal === 0
      ? { kind: "none" }
      : { kind: "gift", credits: usage.giftTotal };
  return failed ? { kind: "failed" } : { kind: "reading" };
}
