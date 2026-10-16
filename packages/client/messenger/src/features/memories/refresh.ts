import type { ApiClient } from "../../api/client";
import {
  clearChatMemories,
  deleteMemory,
  type ClearStarted,
  type DeleteOutcome,
} from "./actions";
import { memoryKeys } from "./queries";

/** The parts of TanStack's QueryClient a refresh uses. */
export interface MemoryCache {
  invalidateQueries(
    filters: r<{ queryKey: readonly unknown[]; exact: boolean }>,
  ): Promise<void>;
}

/**
 * Reads again everything that shows memories or what cites them: the user's
 * memory lists, searches and per-message reads, and the suggestion options a
 * deleted memory was cited by (the server dropped them).
 */
export async function refreshMemories(
  cache: MemoryCache,
  userId: string,
): Promise<void> {
  await Promise.all([
    cache.invalidateQueries({
      queryKey: memoryKeys.all(userId),
      exact: false,
    }),
    cache.invalidateQueries({
      queryKey: ["suggestions", userId],
      exact: false,
    }),
  ]);
}

/** Deletes a memory and, once it is gone, refreshes what showed it. */
export async function deleteMemoryAndRefresh(
  client: ApiClient,
  cache: MemoryCache,
  userId: string,
  memoryId: string,
): Promise<DeleteOutcome> {
  const outcome = await deleteMemory(client, memoryId);
  if (outcome !== "unavailable") await refreshMemories(cache, userId);
  return outcome;
}

/** Starts a clear and refreshes what showed the chat's memories; they go as its batches run. */
export async function clearAndRefresh(
  client: ApiClient,
  cache: MemoryCache,
  userId: string,
  chatKey: string,
): Promise<ClearStarted> {
  const started = await clearChatMemories(client, chatKey);
  if (started.kind === "started" || started.kind === "existing")
    await refreshMemories(cache, userId);
  return started;
}
