import type { JobStreamState } from "@common/contracts/native/jobs";
import { countText } from "../../lib/format";
import type { SuggestionOption, SuggestionRead } from "./requests";
import { reading } from "../../lib/copy";

/** What a target's suggestion slot shows; its geometry is the same in every state. */
export type SlotView =
  | { kind: "options"; options: readonly SuggestionOption[] }
  | { kind: "loading" }
  | { kind: "generating" }
  | { kind: "note"; text: string }
  | {
      kind: "unavailable";
      text: string;
      retry: boolean;
      /** Set when the wait outlasted its budget (C131): which wait, so the screen can say so. */
      stuck?: "read" | "prepare";
    }
  /** A kind a newer API added: nothing to show, nothing wrong. */
  | { kind: "neutral" };

export type SlotInput = {
  read: SuggestionRead | undefined;
  readFailed: boolean;
  /** The pending job's stream, as the sync service reports it. */
  job: JobStreamState | undefined;
  /** The read predates the job's end: the options are being read again. */
  rereading: boolean;
  /** The wait the slot is in (reading or preparing) has gone past its budget (C131). */
  overdue: boolean;
};

const NOT_READY = "Suggestions are not ready. Try again";

/** What the slot says when a wait outlasted its budget; the person can ask again. */
const OVERDUE: Record<"loading" | "generating", SlotView> = {
  loading: {
    kind: "unavailable",
    text: "Suggestions could not be read yet. Try again",
    retry: true,
    stuck: "read",
  },
  generating: {
    kind: "unavailable",
    text: "Suggestions are taking longer than expected. Try again",
    retry: true,
    stuck: "prepare",
  },
};

/** Preparing, unless that has gone on past its budget. */
function generating(overdue: boolean): SlotView {
  return overdue ? OVERDUE.generating : { kind: "generating" };
}

function jobView(
  job: r<JobStreamState> | undefined,
  rereading: boolean,
  overdue: boolean,
): SlotView {
  if (job === undefined || job.state === "streaming" || job.state === "unknown")
    return generating(overdue);
  if (job.state === "done")
    return rereading
      ? generating(overdue)
      : { kind: "unavailable", text: NOT_READY, retry: true };
  switch (job.code ?? "") {
    case "not_requesting_device":
      return {
        kind: "unavailable",
        text: "Suggestions are being prepared on another device.",
        retry: true,
      };
    case "stopped":
    case "signed_out":
    case "device_unregistered":
    case "upgrade_required":
      return {
        kind: "unavailable",
        text: "Suggestions need this phone to sync. Try again",
        retry: true,
      };
    default:
      return {
        kind: "unavailable",
        text: "Suggestions could not be prepared. Try again",
        retry: true,
      };
  }
}

/**
 * The slot's state from the group's read (P3-06) and, while it is pending,
 * the job the sync service streams for it. A failed job is not retried by
 * itself: the person asks again, so a failing target never loops. A read or a
 * job that outlasts its budget is shown as unavailable with a retry; the
 * answer, if it still comes, replaces that line.
 */
export function slotView(input: r<SlotInput>): SlotView {
  const { read } = input;
  if (input.readFailed)
    return {
      kind: "unavailable",
      text: "Suggestions could not be read. Try again",
      retry: true,
    };
  if (read === undefined)
    return input.overdue ? OVERDUE.loading : { kind: "loading" };
  switch (read.kind) {
    case "ready":
      return { kind: "options", options: read.options };
    case "pending":
      return jobView(input.job, input.rereading, input.overdue);
    case "not_processed":
      return { kind: "note", text: "This message has not been read yet." };
    case "not_replyable":
      return { kind: "note", text: "No reply needed." };
    case "not_authorized":
      return {
        kind: "unavailable",
        text: "This chat is not shared with this group.",
        retry: false,
      };
    case "unknown_chat":
    case "device_registration_required":
      return {
        kind: "unavailable",
        text: "This phone is still syncing this chat. Try again",
        retry: true,
      };
    case "capacity_exhausted":
      return { kind: "unavailable", text: NOT_READY, retry: true };
    case "unsupported":
      return { kind: "neutral" };
  }
}

/** The line that stands in for the options while there are none; empty when there is nothing to say. */
export function slotStatusText(view: r<SlotView>): string {
  switch (view.kind) {
    case "loading":
      return reading("suggestions");
    case "generating":
      return "Preparing suggestions…";
    case "note":
    case "unavailable":
      return view.text;
    case "options":
    case "neutral":
      return "";
  }
}

/** The wait a slot view is in, for its budget; null when it is not waiting. */
export function slotWait(view: r<SlotView>): "read" | "prepare" | null {
  if (view.kind === "loading") return "read";
  return view.kind === "generating" ? "prepare" : null;
}

/**
 * What the reply sheet says under an option of the memories it came from:
 * "From 3 memories", or nothing when it was generated from none.
 */
export function sourcesText(total: number): string | null {
  if (total <= 0) return null;
  return `From ${countText(total, "memory", "memories")}`;
}
