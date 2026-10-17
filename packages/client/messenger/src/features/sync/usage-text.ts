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

/** What the status shows with its figures: the month's use, or what is held back and until when. */
function figuresLine(status: r<UsageStatus>, timeZone?: string): string {
  const { figures } = status;
  const used = Math.max(0, figures.quota - figures.quotaLeft);
  const month = `${messageCount(used)} of ${messageCount(figures.quota)} messages used this month`;
  const resets = resetDay(figures.resetsAt, timeZone);
  switch (status.state) {
    case "up_to_date":
    case "analysing":
      return `${month} · Resets ${resets}`;
    case "manually_paused":
      return `You paused history. ${messageCount(figures.quotaLeft)} of ${messageCount(figures.quota)} are left this month.`;
    case "auto_paused":
      return `History used ${messageCount(figures.historyUsed)} messages. ${messageCount(figures.quotaLeft)} of ${messageCount(figures.quota)} are left this month.`;
    case "exhausted":
      return `All ${messageCount(figures.quota)} messages are used. Memorising starts again on ${resets}.`;
  }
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

/** One Space's row in Settings: the state, the figures under it, and the buttons the state offers. */
export type SyncRow = {
  state: UsageStatus["state"];
  title: string;
  subtitle: string;
  icon: (typeof STATE_ICON)[UsageStatus["state"]];
  /** Resume, for a history that is paused and may be let go on by this person; the call it makes. */
  resume: "continue" | "resume" | null;
  /** Upgrade, for the owner of a Space whose month is used up. */
  upgrade: boolean;
};

/**
 * The Settings row of a Space's sync status. `owner` is whether the person owns the Space: only the owner can
 * upgrade it, so anyone else is told whom to ask.
 */
export function syncRow(
  status: r<UsageStatus>,
  owner: boolean,
  timeZone?: string,
): SyncRow {
  const held = status.state !== "up_to_date" && status.state !== "analysing";
  const sentences = [
    figuresLine(status, timeZone),
    ...(held ? [waitingText(status.waiting)] : []),
    ...(status.upgrade && !owner ? ["Ask the Space's owner to upgrade."] : []),
  ].filter((part: string) => part !== "");
  return {
    state: status.state,
    title: SYNC_STATE_TEXT[status.state],
    subtitle: sentences.join(" "),
    icon: STATE_ICON[status.state],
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
