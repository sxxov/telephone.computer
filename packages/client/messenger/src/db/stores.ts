import * as Sentry from "@sentry/react-native";
import { useQuery } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { SQLiteDraftPersistence } from "../data/draft-persistence";
import { DraftStore } from "../data/drafts";
import { recentSearches } from "../data/recent-searches";
import { SQLiteRecentSearchPersistence } from "../data/recent-search-persistence";
import { appApi } from "../api/app";
import { SQLiteFirstRunPersistence } from "../features/auth/first-run-persistence";
import { firstRunRecord } from "../features/auth/first-run-state";
import { localDatabase } from "./local";

let draftWriteFailed = false;
const draftListeners = new Set<() => void>();

function reportDraftFailure(_error: unknown): void {
  draftWriteFailed = true;
  for (const listener of draftListeners) listener();
}

async function openLocalStores() {
  const db = await localDatabase();
  // Searches made from now on are kept; the scopes on screen read theirs.
  recentSearches.attach(
    new SQLiteRecentSearchPersistence(db),
    (error: unknown) => Sentry.captureException(error),
  );
  // The first run's record: where a killed app resumes it (C131).
  if (appApi !== null)
    await firstRunRecord.attach(
      new SQLiteFirstRunPersistence(db),
      appApi.origin,
      (error: unknown) => Sentry.captureException(error),
    );
  return {
    drafts: await DraftStore.open(
      new SQLiteDraftPersistence(db),
      reportDraftFailure,
    ),
  };
}

/**
 * The drafts on this phone. They are opened once per process: one draft
 * store keeps one draft per owner and chat (C56).
 */
export function useLocalStores() {
  return useQuery({
    queryKey: ["local", "stores"],
    queryFn: openLocalStores,
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
  });
}

/** True once a draft could not be written to this phone. */
export function useDraftWriteFailed(): boolean {
  return useSyncExternalStore(
    (listener: () => void) => {
      draftListeners.add(listener);
      return () => {
        draftListeners.delete(listener);
      };
    },
    () => draftWriteFailed,
  );
}
