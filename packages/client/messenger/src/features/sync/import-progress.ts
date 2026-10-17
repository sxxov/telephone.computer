import type { SourceNetwork } from "@common/contracts/source";
import type { ReadImportCoverageResponse } from "@common/contracts/native/sync";
import { NETWORKS } from "../../ui/networks";
import { handledMessages } from "./memory-progress";

// What the first run's "Importing Chats" screen (FTUE08) shows, read from each
// connection's import coverage (M10). Coverage counts messages, not chats, so
// the screen says messages; and an exhausted source is not proof that the
// whole history was there, so "done" means everything found is processed.
//
// This is the server's side of the import, which FTUE08 no longer waits on
// (C131): the screen reads the import onto the phone (phone-import.ts) and the
// Space screen and FTUE11 the memory progress (memory-progress.ts). ImportingScreen and
// DoneScreen still use `importRow`, `importOverall`, `importedText` and
// `useImportProgress` until NU-12 replaces them; then they go.

type ImportState = "waiting" | "looking" | "importing" | "done";

export type ImportRow = {
  network: SourceNetwork;
  name: string;
  state: ImportState;
  discovered: number;
  /** Messages the import is finished with, one way or another. */
  handled: number;
  processed: number;
  /** 0 to 1. */
  fraction: number;
  /** The share, or the word for a state that has none yet. */
  right: string;
  status: string;
};

/** A count short enough for the 120 pt ring: 9,999 and below in full, then 12K, 1.2M. */
function compactCount(count: number): string {
  if (count < 10_000) return String(count);
  if (count < 1_000_000) return `${String(Math.round(count / 1000))}K`;
  return `${(count / 1_000_000).toFixed(1)}M`;
}

/** "185 messages imported", or the line that says the first of them are still being found. */
export function importedText(messages: number): string {
  if (messages === 0) return "Your history is still being found";
  return `${compactCount(messages)} ${messages === 1 ? "message" : "messages"} imported`;
}

function statusLine(coverage: r<ReadImportCoverageResponse>): string {
  const parts = [
    `Found ${String(coverage.discovered)}`,
    `imported ${String(coverage.processed)}`,
  ];
  if (coverage.failed > 0) parts.push(`${String(coverage.failed)} failed`);
  if (coverage.unavailable > 0)
    parts.push(`${String(coverage.unavailable)} unavailable`);
  return parts.join(" · ");
}

/** One network's row, from its coverage; none yet means the import has not started. */
export function importRow(
  network: SourceNetwork,
  coverage: r<ReadImportCoverageResponse> | undefined,
): ImportRow {
  const name = NETWORKS[network].label;
  const empty = {
    network,
    name,
    discovered: 0,
    handled: 0,
    processed: 0,
    fraction: 0,
  };
  if (coverage === undefined)
    return {
      ...empty,
      state: "waiting",
      right: "Waiting",
      status: "Waiting to start",
    };
  if (coverage.discovered === 0)
    return {
      ...empty,
      state: "looking",
      right: "Starting",
      status: "Looking for messages",
    };
  const handled = handledMessages(coverage);
  const fraction = handled / coverage.discovered;
  return {
    network,
    name,
    state: handled >= coverage.discovered ? "done" : "importing",
    discovered: coverage.discovered,
    handled,
    processed: coverage.processed,
    fraction,
    right: `${String(Math.floor(fraction * 100))}%`,
    status: statusLine(coverage),
  };
}

export type ImportOverall = {
  done: boolean;
  fraction: number;
  /** The ring's figure and caption. */
  figure: string;
  caption: string;
  label: string;
  /** All messages imported, across the networks. */
  processed: number;
};

/** The whole import: done when every linked network is. */
export function importOverall(rows: readonly r<ImportRow>[]): ImportOverall {
  const discovered = rows.reduce(
    (sum: number, row: r<ImportRow>) => sum + row.discovered,
    0,
  );
  const handled = rows.reduce(
    (sum: number, row: r<ImportRow>) => sum + row.handled,
    0,
  );
  const processed = rows.reduce(
    (sum: number, row: r<ImportRow>) => sum + row.processed,
    0,
  );
  const figure = compactCount(processed);
  const caption =
    discovered === 0
      ? "none found yet"
      : `of ${compactCount(discovered)} messages`;
  return {
    done:
      rows.length > 0 &&
      rows.every((row: r<ImportRow>) => row.state === "done"),
    fraction: discovered === 0 ? 0 : handled / discovered,
    figure,
    caption,
    label: `Imported ${figure} ${caption}`,
    processed,
  };
}
