import type { ReadImportCoverageResponse } from "@common/contracts/native/sync";
import { countText, grouped } from "../../lib/format";
import type { GroupItem } from "../groups/requests";
import type { Selection } from "../groups/selection";
import { findFact, type SetupFact } from "./setup-status";

// How far the reading of a Space's messages for memories has come (C131): the
// Space screen shows it under the status line and FTUE11 when a Space was
// created. It comes from the import coverage the phone keeps for the history
// runs and live windows it sent to the API (coverage.ts; a small chat is one
// live window, not a run), which exist only for a chat a Space registered.
// The phone keeps it per connection and per chat key, so a Space's share is
// the coverage of the chats it shares (spaceReading); FTUE11 shows the
// phone's total for the Space just created.
// This is not the import onto the phone: that never waits on a Space or the
// server (phone-import.ts).

type Coverage = r<ReadImportCoverageResponse>;

/**
 * The coverage that counts for one Space: Select All is every chat, so the
 * connections' totals; otherwise the chats of its selection, by chat key, in
 * whichever connection holds them (a key names one account's chat). Until the
 * selection is known whole, nothing counts, so the share never grows in steps
 * as the selection's pages arrive; a connection that has not answered counts
 * for nothing.
 */
export function spaceReading(
  selection: r<Selection> | null,
  totals: readonly (Coverage | undefined)[],
  chats: readonly (ReadonlyMap<string, Coverage> | undefined)[],
): readonly Coverage[] {
  if (selection === null) return [];
  if (selection.mode === "all") return totals.filter(isCoverage);
  if (!selection.complete) return [];
  const own: Coverage[] = [];
  for (const connection of chats) {
    if (connection === undefined) continue;
    for (const chatKey of selection.keys) {
      const coverage = connection.get(chatKey);
      if (coverage !== undefined) own.push(coverage);
    }
  }
  return own;
}

function isCoverage(coverage: Coverage | undefined): coverage is Coverage {
  return coverage !== undefined;
}

/** Messages the history runs are finished with, one way or another, never more than were found. */
function handledMessages(coverage: Coverage): number {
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
        : `${grouped(read)} of ${countText(found, "message")} read`,
    note:
      unread > 0 ? `${countText(unread, "message")} could not be read` : null,
  };
}

/**
 * What a finished reading says as a checklist line, "21 messages read": once every message found is finished with,
 * the share is no longer a progress to show, only a fact to tick (AD2-10).
 */
export function finishedReadingText(progress: r<MemoryProgress>): string {
  return `${countText(progress.read, "message")} read`;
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
