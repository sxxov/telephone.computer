import type { ReadImportCoverageResponse } from "@common/contracts/native/sync";
import type { GroupItem } from "../groups/requests";
import { countWord, groupedCount } from "./count-text";
import { findFact, type SetupFact } from "./setup-status";

// How far the reading of a Space's messages for memories has come (C131): the
// Space screen shows it under the status line and FTUE11 when a Space was
// created. It comes from the import coverage the phone keeps for the history
// runs it sent to the API (coverage.ts). The coverage is kept per connection,
// not per Space (the API's chat keys do not say which connection a chat is
// on), and a history run exists only for a chat a Space registered, so these
// counts are the phone's reading for its Spaces. This is not the import onto
// the phone: that never waits on a Space or the server (phone-import.ts).

type Coverage = r<ReadImportCoverageResponse>;

/** Messages the history runs are finished with, one way or another, never more than were found. */
export function handledMessages(coverage: Coverage): number {
  return Math.min(
    coverage.discovered,
    coverage.processed + coverage.failed + coverage.unavailable,
  );
}

export type MemoryProgress = {
  /** `waiting`: no message found yet; `reading`; `done`: every message found is finished with. */
  state: "waiting" | "reading" | "done";
  /** Messages read for memories (their windows were committed), of `found`. */
  read: number;
  found: number;
  /** Messages that failed or that the phone could no longer supply; never counted as read. */
  unread: number;
  /** 0 to 1: the messages finished with, of those found. */
  fraction: number;
  /** "1,240 of 18,000 messages read", or the line that says the first messages are still being found. */
  text: string;
  /** "12 messages could not be read", or null when there are none. */
  note: string | null;
};

/** The reading across the connections' coverage; a connection with no answer yet counts for nothing. */
function memoryProgress(
  coverages: readonly (Coverage | undefined)[],
): MemoryProgress {
  let found = 0;
  let read = 0;
  let handled = 0;
  for (const coverage of coverages) {
    if (coverage === undefined) continue;
    found += coverage.discovered;
    read += Math.min(coverage.discovered, coverage.processed);
    handled += handledMessages(coverage);
  }
  const unread = handled - read;
  const state = found === 0 ? "waiting" : handled >= found ? "done" : "reading";
  return {
    state,
    read,
    found,
    unread,
    fraction: found === 0 ? 0 : handled / found,
    text:
      state === "waiting"
        ? "Looking for messages to read"
        : `${groupedCount(read)} of ${countWord(found, "message", "messages")} read`,
    note:
      unread > 0
        ? `${countWord(unread, "message", "messages")} could not be read`
        : null,
  };
}

/**
 * The line on a Space's screen. Only an active Space reads: a Space still
 * being set up says so in its status line, and a paused or expired one has no
 * AI, so it shows nothing.
 */
export function spaceMemoryProgress(
  status: GroupItem["status"],
  coverages: readonly (Coverage | undefined)[],
): MemoryProgress | null {
  return status === "active" ? memoryProgress(coverages) : null;
}

/**
 * FTUE11's line: only when a Space was created (the checklist's Space fact is
 * done or still being set up, not waiting for the person to create one), else
 * null and the screen shows no reading progress.
 */
export function allSetMemoryProgress(
  facts: readonly r<SetupFact>[],
  coverages: readonly (Coverage | undefined)[],
): MemoryProgress | null {
  const space = findFact(facts, "space_active");
  return space === undefined || space.state === "needs_user"
    ? null
    : memoryProgress(coverages);
}
