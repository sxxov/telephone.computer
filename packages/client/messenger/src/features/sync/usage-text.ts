import type { UsageStatus } from "./usage-status";

// The words of a Space's sync status (BP-05, C134): the five states, the figures under them, and the banner
// that asks what to do when history pauses itself. The numbers are the API's usage counts; nothing here is a limit.

const COUNT = new Intl.NumberFormat("en-US");

/** A count of messages as the screens write it: "37,700". */
function messageCount(count: number): string {
  return COUNT.format(count);
}

/** The day a period ends, in the phone's time zone unless one is given ("Nov 3"). */
function resetDay(iso: string, timeZone?: string): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    ...(timeZone === undefined ? {} : { timeZone }),
  }).format(new Date(iso));
}

/** The status of a Space's sync, in the five states of C134. */
const SYNC_STATE_TEXT: Readonly<Record<UsageStatus["state"], string>> = {
  up_to_date: "Up to date",
  analysing: "Analysing latest messages",
  auto_paused: "Automatically paused to save usage",
  manually_paused: "Manually paused",
  exhausted: "Stopped for insufficient monthly usage",
};

/** The title of a Space whose live messages are paused while history still runs on the gift. */
const LIVE_PAUSED = "Live messages paused";

/** Whether the status is history running (or done) while live messages are paused: its own title and figures. */
function livePausedOnly(status: r<UsageStatus>): boolean {
  return (
    status.livePaused &&
    (status.state === "up_to_date" || status.state === "analysing")
  );
}

/** The history's line under "Live messages paused": still importing on the gift, or done. */
function historyLine(status: r<UsageStatus>): string {
  return status.state === "analysing"
    ? "History is still importing with your gift."
    : "History is up to date.";
}

/** What the status shows with its figures: the month's use, or what is held back and until when. */
function figuresLine(status: r<UsageStatus>, timeZone?: string): string {
  const { figures } = status;
  const used = Math.max(0, figures.quota - figures.quotaLeft);
  const month = `${messageCount(used)} of ${messageCount(figures.quota)} messages used this month`;
  const resets = resetDay(figures.resetsAt, timeZone);
  if (livePausedOnly(status))
    return `Monthly quota used · Resets ${resets}. ${historyLine(status)}`;
  switch (status.state) {
    case "up_to_date":
    case "analysing":
      return `${month} · Resets ${resets}`;
    case "manually_paused":
      return `You paused history. ${leftLine(status, resets)}`;
    case "auto_paused":
      return `History used ${messageCount(figures.historyUsed)} messages. ${leftLine(status, resets)}`;
    case "exhausted":
      return `All ${messageCount(figures.quota)} messages are used. Memorising starts again on ${resets}.`;
  }
}

/** What is left of the month, or, with the quota used, that live messages are paused until the reset. */
function leftLine(status: r<UsageStatus>, resets: string): string {
  const { figures } = status;
  return status.livePaused
    ? `Live messages are paused until ${resets}: the monthly quota is used.`
    : `${messageCount(figures.quotaLeft)} of ${messageCount(figures.quota)} are left this month.`;
}

/** "3 chats waiting." for the chats on this phone whose history waits; "" when none do. */
function waitingText(waiting: number): string {
  if (waiting === 0) return "";
  return `${String(waiting)} ${waiting === 1 ? "chat" : "chats"} waiting.`;
}

/** The glyph of each state, in the Settings row. */
const STATE_ICON = {
  up_to_date: "checkCircle",
  analysing: "clock",
  auto_paused: "pause",
  manually_paused: "pause",
  exhausted: "warning",
} as const satisfies Record<UsageStatus["state"], string>;

/** One Space's sync status row: the state, the figures under it, and the buttons the state offers. */
export type SyncRow = {
  state: UsageStatus["state"];
  /** Live messages are refused for the month (`UsageStatus.livePaused`). */
  livePaused: boolean;
  title: string;
  subtitle: string;
  icon: (typeof STATE_ICON)[UsageStatus["state"]] | "pause";
  /** Resume, for a history that is paused and may be let go on by this person; the call it makes. */
  resume: "continue" | "resume" | null;
  /** Upgrade, for the owner of a Space whose month is used up. */
  upgrade: boolean;
};

/**
 * The row of a Space's sync status, on its screen. `owner` is whether the person owns the Space: only the owner can
 * upgrade it, so anyone else is told whom to ask. With the month's quota used while history still runs on the gift,
 * the row says live messages are paused (the owner's answer, 2026-10-19), not "Up to date".
 */
export function syncRow(
  status: r<UsageStatus>,
  owner: boolean,
  timeZone?: string,
): SyncRow {
  const held =
    status.livePaused ||
    (status.state !== "up_to_date" && status.state !== "analysing");
  const sentences = [
    figuresLine(status, timeZone),
    ...(held ? [waitingText(status.waiting)] : []),
    ...(status.upgrade && !owner ? ["Ask the Space's owner to upgrade."] : []),
  ].filter((part: string) => part !== "");
  const live = livePausedOnly(status);
  return {
    state: status.state,
    livePaused: status.livePaused,
    title: live ? LIVE_PAUSED : SYNC_STATE_TEXT[status.state],
    subtitle: sentences.join(" "),
    icon: live ? "pause" : STATE_ICON[status.state],
    resume: status.action,
    upgrade: status.upgrade && owner,
  };
}

/** The banner that asks what to do when history paused itself to save usage. */
export type HistoryBanner = {
  title: string;
  body: string;
  /** Continue or Keep paused: for the owner or an admin; anyone else can only be told. */
  choice: boolean;
};

/**
 * The banner of a Space whose history paused itself (C134), on the Space and on its Chats tab, with the figures;
 * null in every other state.
 */
export function historyBanner(
  status: r<UsageStatus> | null,
): HistoryBanner | null {
  if (status === null || status.state !== "auto_paused") return null;
  const { figures } = status;
  const used = `History has used ${messageCount(figures.historyUsed)} messages. ${messageCount(figures.quotaLeft)} of this month's ${messageCount(figures.quota)} are kept for new messages.`;
  const choice = status.action === "continue";
  return {
    title: "History paused to save usage",
    body: choice
      ? `${used} Continue to let history use them too, or keep it paused.`
      : `${used} The Space's owner or an admin can let it continue.`,
    choice,
  };
}
