import { useSyncExternalStore } from "react";
import { emptyDraft, type GroupDraft } from "../draft";
import type { IssuedInvitation, IssuedLink } from "../space-creation";

// The Space being created, across the screens of the new Space flow. It is
// view state only, like the chosen tab: the Space itself is made on the
// server by Subscribe, and what must outlive a failure is `created`.
let draft: r<GroupDraft> = emptyDraft();
// The invitations the server issued when the Space was made, kept until the
// owner has seen the codes to pass on.
let issued: readonly IssuedInvitation[] = [];
// The invite link made with the Space, or one the owner just made on its screen: its token is shown once, so
// it is kept here until that screen closes.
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

export function setIssuedInvitations(
  invitations: readonly IssuedInvitation[],
): void {
  issued = invitations;
  notify();
}

export function setIssuedLink(link: r<IssuedLink> | null): void {
  issuedLink = link;
  notify();
}

export function useGroupDraft(): r<GroupDraft> {
  return useSyncExternalStore(subscribe, () => draft);
}

/** The invitation codes of the Space just made, for the owner to send. */
export function useIssuedInvitations(): readonly IssuedInvitation[] {
  return useSyncExternalStore(subscribe, () => issued);
}

/** The invite link whose token this phone holds, for the owner to share. */
export function useIssuedLink(): r<IssuedLink> | null {
  return useSyncExternalStore(subscribe, () => issuedLink);
}
