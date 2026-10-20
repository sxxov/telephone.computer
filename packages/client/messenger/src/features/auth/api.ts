import * as Sentry from "@sentry/react-native";
import { useMutation, useQuery } from "@tanstack/react-query";
import * as ImagePicker from "expo-image-picker";
import { useSyncExternalStore } from "react";
import { PermissionsAndroid, Platform } from "react-native";
import { useApi } from "../../api/context";
import { PLATFORM } from "../../lib/platform/platform";
import { appPlatform } from "../../native/app";
import { accountKeys, useAccount } from "../account/api";
import { firstRun } from "./first-run";
import {
  requestNotificationPermission,
  type PermissionPlatform,
  type PermissionResult,
} from "./notification-permission";
import { endedWithSpace } from "./first-run-record";
import { firstRunRecord } from "./first-run-state";
import { profileDraft, type ProfileDraft } from "./profile";

/** Whether the first run is under way on this phone. */
export function useFirstRunActive(): boolean {
  return useSyncExternalStore(firstRun.subscribe, firstRun.isActive);
}

/**
 * Whether the notice of the first run (C134) is still to be shown: the first run ended by going to create a Space,
 * and the person has not yet seen what comes with it. It reads the first run's record, which outlives a killed app;
 * `acknowledge` marks the notice seen (the record ends as "done"), so it is shown once.
 */
export function useFirstSpaceNotice(): {
  show: boolean;
  acknowledge: () => void;
} {
  const account = useAccount();
  const snapshot = useSyncExternalStore(
    firstRunRecord.subscribe,
    firstRunRecord.snapshot,
  );
  const owner = account.data?.kind === "signed_in" ? account.data.userId : null;
  return {
    show: owner !== null && endedWithSpace(snapshot.record, owner),
    acknowledge: () => firstRunRecord.finish(),
  };
}

/** What the person typed on "About You" so far. */
export function useProfileDraft(): ProfileDraft {
  return useSyncExternalStore(profileDraft.subscribe, profileDraft.getDraft);
}

/**
 * Whether this phone holds an API session: a read of the keychain, no network,
 * so a new install is known to be signed out at once. It is read again when
 * the account is (signing in, signing out and ending the session all
 * invalidate the account queries).
 */
export function useSessionPresent() {
  const api = useApi();
  return useQuery({
    queryKey: [...accountKeys.all, "session"],
    queryFn: async () => (await api?.cookies.header()) !== "",
    enabled: api !== null,
  });
}

/** The system's photo picker for the profile photo: one square image, copied into the app's cache. Null when none was chosen. */
async function pickProfilePhoto(): Promise<string | null> {
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ["images"],
    allowsEditing: true,
    aspect: [1, 1],
    quality: 0.8,
  });
  return result.canceled ? null : (result.assets[0]?.uri ?? null);
}

/** Picks the profile photo and keeps it in the draft. A picker that fails is reported; there is no photo then. */
export function usePickProfilePhoto() {
  return useMutation({
    mutationFn: pickProfilePhoto,
    onSuccess: (uri: string | null) => {
      if (uri !== null) profileDraft.setPhoto(uri);
    },
    onError: (error: unknown) => Sentry.captureException(error),
  });
}

/** The platform calls behind the notification question: the system's own prompt on each platform. */
const systemPermission: PermissionPlatform = {
  os: PLATFORM,
  version: Platform.Version,
  readIos: async () =>
    (await appPlatform.readNotificationAuthorization({})).status,
  requestIos: async () =>
    (await appPlatform.requestNotificationAuthorization({})).status,
  requestAndroid: () =>
    PermissionsAndroid.request(
      PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
    ),
};

/**
 * Asks the system for permission to show notifications, then calls `onDone`
 * with how it ended. A system call that fails is reported and ends as
 * `denied`: the step is a question, and never stops the first run. The caller
 * decides what each answer does (a `blocked` one sends to the settings).
 */
export function useAskForNotifications(
  onDone: (result: PermissionResult) => void,
) {
  return useMutation({
    mutationFn: (): Promise<PermissionResult> =>
      requestNotificationPermission(systemPermission),
    onSuccess: onDone,
    onError: (error: unknown) => {
      Sentry.captureException(error);
      onDone("denied");
    },
  });
}
