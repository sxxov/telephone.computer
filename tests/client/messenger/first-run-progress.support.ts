import type { ChatCoverage } from "@common/contracts/native/sync";
import { readChatCoverage } from "../../../packages/client/messenger/src/features/sync/coverage";
import {
  spaceMemoryProgress,
  spaceReading,
} from "../../../packages/client/messenger/src/features/sync/memory-progress";
import { syncState } from "./first-run-flows.support";
import type { Shell } from "./first-run-shell.support";

// A Space's memory progress as its screen shows it (FT-10): the app's own model over the coverage the sync
// service reports through the bridge, for a Space with Select All (the connection's total) or with chosen
// chats (the per-chat coverage, every page).

const SELECTION = { accessEpoch: 1, complete: true } as const;

/** The progress line of a Select All Space, and the total coverage under it. */
export async function selectAllProgress(shell: r<Shell>) {
  const { coverage } = await syncState(shell);
  return {
    coverage,
    shown: spaceMemoryProgress(
      "active",
      spaceReading(
        { ...SELECTION, mode: "all", keys: new Set<string>() },
        [coverage],
        [],
      ),
    ),
  };
}

/** The phone's coverage of each chat, by chat key, read page by page as the app reads it. */
export function chatCoverage(
  shell: r<Shell>,
): Promise<ReadonlyMap<string, ChatCoverage>> {
  return readChatCoverage(
    shell.bridge,
    shell.connections[0]!,
    new AbortController().signal,
  );
}

/** The progress line of a Space with these chats chosen. */
export function chosenProgress(
  chats: ReadonlyMap<string, ChatCoverage>,
  chosen: ReadonlySet<string>,
) {
  return spaceMemoryProgress(
    "active",
    spaceReading({ ...SELECTION, mode: "explicit", keys: chosen }, [], [chats]),
  );
}
