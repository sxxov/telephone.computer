import { selectionHints } from "../../../packages/client/messenger/src/features/sync/resume";
import {
  controlSpaceHistory,
  readSpaceUsage,
  type HistoryAction,
} from "../../../packages/client/messenger/src/features/sync/usage-requests";
import {
  deviceSync,
  usageStatus,
} from "../../../packages/client/messenger/src/features/sync/usage-status";
import { syncState } from "./first-run-flows.support";
import type { Shell } from "./first-run-shell.support";

// A Space's usage and the controls on its history as the app uses them (BP-04): the usage read, a continue,
// pause or resume followed by the hint that wakes the phone's sync services (the hook's `onSuccess`,
// features/sync/usage-api.ts), and the status model over the usage and the device's sync status.

export { usageStatus };

/** One Space's usage and where its history stands, as `useSpaceUsage` reads it. */
export function spaceUsage(shell: r<Shell>, groupId: string) {
  return readSpaceUsage(shell.app.client, groupId);
}

/** Continues, pauses or resumes a Space's history as `useHistoryControl` does: the call, then the hint. */
export async function controlHistory(
  shell: r<Shell>,
  groupId: string,
  action: HistoryAction,
) {
  const usage = await controlSpaceHistory(shell.app.client, groupId, action);
  selectionHints.emit();
  return usage;
}

/** The phone's sync, summed over its connections, as the status model takes it. */
export async function deviceStatus(shell: r<Shell>) {
  const { status } = await syncState(shell);
  if (!("state" in status)) throw new Error("the sync status was unreadable");
  return deviceSync([status]);
}
