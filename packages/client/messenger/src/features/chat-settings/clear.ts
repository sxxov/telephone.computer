import type { ClearProgress, ClearStarted } from "../memories/actions";

/** Where clearing a chat's memories stands, as the Memories rows show it. */
export type ClearStep = "idle" | "clearing" | "cleared" | "failed" | "busy";

/** The parts of the start mutation the step reads. */
export type ClearState = {
  readonly status: "idle" | "pending" | "success" | "error";
  readonly data: ClearStarted | undefined;
};

/**
 * The step a clear is at. The server clears in batches, so a started clear is
 * `clearing` until its progress says `done`. A chat the server does not know
 * has no memories, which is as good as cleared. A failed progress read leaves
 * `failed` with a way to try again: asking for a clear already running answers
 * with that one, so trying again is safe.
 */
export function clearStep(
  start: r<ClearState>,
  progress: r<ClearProgress> | null,
  progressFailed: boolean,
): ClearStep {
  switch (start.status) {
    case "idle":
      return "idle";
    case "pending":
      return "clearing";
    case "error":
      return "failed";
    case "success":
      return started(start.data, progress, progressFailed);
  }
}

function started(
  data: r<ClearStarted> | undefined,
  progress: r<ClearProgress> | null,
  progressFailed: boolean,
): ClearStep {
  switch (data?.kind) {
    case "started":
    case "existing":
      return running(progress, progressFailed);
    case "not_found":
      return "cleared";
    case "capacity_exhausted":
      return "busy";
    case "unavailable":
    case "unsupported":
    case undefined:
      return "failed";
  }
}

function running(
  progress: r<ClearProgress> | null,
  progressFailed: boolean,
): ClearStep {
  if (progressFailed) return "failed";
  if (progress === null) return "clearing";
  if (progress.kind !== "status") return "failed";
  if (progress.state === "done") return "cleared";
  return progress.state === "failed" ? "failed" : "clearing";
}

/** What the group's caption says about a clear; undefined when there is nothing to say. */
export function clearCaption(step: ClearStep): string | undefined {
  switch (step) {
    case "idle":
      return undefined;
    case "clearing":
      return "Clearing memories…";
    case "cleared":
      return "Memories cleared.";
    case "failed":
      return "Couldn't clear memories. Try again.";
    case "busy":
      return "Too many memories are being cleared. Try again shortly.";
  }
}
