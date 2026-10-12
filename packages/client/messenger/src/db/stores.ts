import { useQuery } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { SQLiteDraftPersistence } from "../data/draft-persistence";
import { DraftStore } from "../data/drafts";
import { LocalGroups } from "../data/groups";
import { localDatabase } from "./local";

let draftWriteFailed = false;
const draftListeners = new Set<() => void>();

function reportDraftFailure(_error: unknown): void {
  draftWriteFailed = true;
  for (const listener of draftListeners) listener();
}

async function openLocalStores() {
  const db = await localDatabase();
  return {
    drafts: await DraftStore.open(
      new SQLiteDraftPersistence(db),
      reportDraftFailure,
    ),
    groups: new LocalGroups(db),
  };
}

/**
 * The drafts and local filters on this phone. They are opened once per
 * process: one draft store keeps one draft per owner and chat (C56).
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
