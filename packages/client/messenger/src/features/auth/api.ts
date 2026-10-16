import * as Sentry from "@sentry/react-native";
import { useMutation, useQuery } from "@tanstack/react-query";
import * as ImagePicker from "expo-image-picker";
import { useSyncExternalStore } from "react";
import { PermissionsAndroid, Platform } from "react-native";
import { useApi } from "../../api/context";
import { accountKeys } from "../account/api";
import { firstRun } from "./first-run";
import {
  requestNotificationPermission,
  type PermissionResult,
} from "./notification-permission";
import { profileDraft, type ProfileDraft } from "./profile";

/** Whether the first run is under way on this phone. */
export function useFirstRunActive(): boolean {
  return useSyncExternalStore(firstRun.subscribe, firstRun.isActive);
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

/**
 * Asks the system for permission to show notifications, then calls `onDone`
 * whatever the answer (or a failure of the system call, which is reported):
 * the step is a question, and never stops the first run.
 */
export function useAskForNotifications(onDone: () => void) {
  return useMutation({
    mutationFn: (): Promise<PermissionResult> =>
      requestNotificationPermission({
        os: Platform.OS,
        version: Platform.Version,
        requestAndroid: () =>
          PermissionsAndroid.request(
            PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
          ),
      }),
    onError: (error: unknown) => Sentry.captureException(error),
    onSettled: onDone,
  });
}
