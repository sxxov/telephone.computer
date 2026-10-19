import { useSyncExternalStore } from "react";
import { emptyDraft, type GroupDraft } from "../draft";
import type { IssuedLink } from "../space-creation";

// The Space being created, across the screens of the new Space flow. It is
// view state only, like the chosen tab: the Space itself is made on the
// server by Subscribe, and what must outlive a failure is `created`.
let draft: r<GroupDraft> = emptyDraft();
// The invite link the owner made on a Space's invite page: its token is shown once, so it is kept here to share
// again until the app closes.
let issuedLink: r<IssuedLink> | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Changes the draft; the change takes the current draft and returns the next. */
export function updateDraft(
  change: (draft: r<GroupDraft>) => GroupDraft,
): void {
  draft = change(draft);
  notify();
}

/** Starts the flow again with nothing chosen. */
export function resetDraft(): void {
  draft = emptyDraft();
  notify();
}

export function setIssuedLink(link: r<IssuedLink> | null): void {
  issuedLink = link;
  notify();
}

export function useGroupDraft(): r<GroupDraft> {
  return useSyncExternalStore(subscribe, () => draft);
}

/** The invite link whose token this phone holds, for the owner to share. */
export function useIssuedLink(): r<IssuedLink> | null {
  return useSyncExternalStore(subscribe, () => issuedLink);
}
