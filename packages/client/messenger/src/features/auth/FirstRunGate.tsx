import { useRootNavigationState, useRouter, useSegments } from "expo-router";
import { useEffect, useSyncExternalStore } from "react";
import { useAccount } from "../account/api";
import { useFirstRunActive } from "./api";
import { useEntry } from "./entry";
import { firstRun } from "./first-run";
import { stepOfSegments, type RecordedStep } from "./first-run-record";
import { firstRunRecord } from "./first-run-state";
import { profileDraft } from "./profile";

/**
 * Keeps the first run's record while the first run is under way (C131): the
 * screen the person reached, that the first run ended, and the About You name
 * until it is saved. The record is the signed-in account's, so it writes once
 * the account is known.
 */
function useFirstRunRecord(
  owner: string | null,
  step: RecordedStep | null,
): void {
  const active = useFirstRunActive();
  const { loaded } = useSyncExternalStore(
    firstRunRecord.subscribe,
    firstRunRecord.snapshot,
  );
  useEffect(() => {
    firstRunRecord.bind(owner);
  }, [owner]);
  useEffect(
    () => firstRun.onFinish((endedAt) => firstRunRecord.finish(endedAt)),
    [],
  );
  useEffect(() => {
    if (owner === null || !loaded || !active || step === null) return;
    firstRunRecord.visit(step);
  }, [owner, loaded, active, step]);
  useEffect(() => {
    if (owner === null || !loaded) return;
    // A name typed before the app was killed comes back; one typed since is kept.
    profileDraft.restore(firstRunRecord.savedName(owner));
    firstRunRecord.setName(profileDraft.getDraft().name);
    return profileDraft.subscribe(() =>
      firstRunRecord.setName(profileDraft.getDraft().name),
    );
  }, [owner, loaded]);
}

/**
 * Sends the person to the first run after the app has started: signed out
 * later (the session ended, the account was deleted), or signed in with a
 * first run left unfinished, which resumes on the step it was on. It draws
 * nothing. The opening screen decides at start (see `app/index.tsx`), so this
 * stays out of the way until the app has left it.
 */
export function FirstRunGate() {
  const router = useRouter();
  const segments = useSegments();
  const account = useAccount();
  const owner = account.data?.kind === "signed_in" ? account.data.userId : null;
  const navigationReady = useRootNavigationState()?.key !== undefined;
  const { entry, settled } = useEntry(segments[0] === "onboarding");
  // The opening screen has no segments; the router types them as at least one.
  const atStart = (segments as readonly string[]).length === 0;
  const path = entry.kind === "go" && !atStart ? entry.path : null;
  useFirstRunRecord(owner, stepOfSegments(segments as readonly string[]));
  // The first read of what the entry needs decides, once; later changes do not.
  useEffect(() => {
    if (settled) firstRun.markLinkedChecked();
  }, [settled]);
  useEffect(() => {
    if (!navigationReady || path === null) return;
    firstRun.begin();
    router.replace(path);
  }, [navigationReady, path, router]);
  return null;
}
