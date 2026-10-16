import { useRootNavigationState, useRouter, useSegments } from "expo-router";
import { useEffect } from "react";
import { useEntry } from "./entry";
import { firstRun } from "./first-run";

/**
 * Sends the person to the first run after the app has started: signed out
 * later (the session ended, the account was deleted), or signed in with no chat
 * app linked. It draws nothing. The opening screen decides at start (see
 * `app/index.tsx`), so this stays out of the way until the app has left it.
 */
export function FirstRunGate() {
  const router = useRouter();
  const segments = useSegments();
  const navigationReady = useRootNavigationState()?.key !== undefined;
  const { entry, linkedKnown } = useEntry(segments[0] === "onboarding");
  // The opening screen has no segments; the router types them as at least one.
  const atStart = (segments as readonly string[]).length === 0;
  const path = entry.kind === "go" && !atStart ? entry.path : null;
  // The first read of the connectors decides, once; later changes do not.
  useEffect(() => {
    if (linkedKnown) firstRun.markLinkedChecked();
  }, [linkedKnown]);
  useEffect(() => {
    if (!navigationReady || path === null) return;
    firstRun.begin();
    router.replace(path);
  }, [navigationReady, path, router]);
  return null;
}
