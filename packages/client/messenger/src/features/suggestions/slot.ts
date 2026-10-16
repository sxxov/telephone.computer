import type { JobStreamState } from "@common/contracts/native/jobs";
import type { SuggestionRead } from "./requests";

/** What a target's suggestion slot shows; its geometry is the same in every state. */
export type SlotView =
  | { kind: "options"; options: readonly string[] }
  | { kind: "loading" }
  | { kind: "generating" }
  | { kind: "note"; text: string }
  | { kind: "unavailable"; text: string; retry: boolean }
  /** A kind a newer API added: nothing to show, nothing wrong. */
  | { kind: "neutral" };

export type SlotInput = {
  read: SuggestionRead | undefined;
  readFailed: boolean;
  /** The pending job's stream, as the sync service reports it. */
  job: JobStreamState | undefined;
  /** The read predates the job's end: the options are being read again. */
  rereading: boolean;
};

const NOT_READY = "Suggestions are not ready. Try again";

function jobView(
  job: r<JobStreamState> | undefined,
  rereading: boolean,
): SlotView {
  if (job === undefined || job.state === "streaming" || job.state === "unknown")
    return { kind: "generating" };
  if (job.state === "done")
    return rereading
      ? { kind: "generating" }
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
 * itself: the person asks again, so a failing target never loops.
 */
export function slotView(input: r<SlotInput>): SlotView {
  const { read } = input;
  if (input.readFailed)
    return {
      kind: "unavailable",
      text: "Suggestions could not be read. Try again",
      retry: true,
    };
  if (read === undefined) return { kind: "loading" };
  switch (read.kind) {
    case "ready":
      return { kind: "options", options: read.options };
    case "pending":
      return jobView(input.job, input.rereading);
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
      return "Reading suggestions…";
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
