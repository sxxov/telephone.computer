import type { LocalConnection } from "@common/contracts/connector";
import * as Sentry from "@sentry/react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useMemo } from "react";
import { PermissionsAndroid, Platform } from "react-native";
import { appApi, secureStore } from "../../api/app";
import type { ApiClient } from "../../api/client";
import { routes } from "../../api/routes";
import type { LinkedLocalAccount } from "../../connectors/runtime";
import { appPlatform } from "../../native/app";
import type { NativeBridge } from "../../native/read-model";
import { useReadModel } from "../../native/context";
import { selectionHints } from "../sync/resume";
import { syncedConnections } from "../sync/status";
import { focusChat } from "./focus";
import {
  ensurePushRegistration,
  perNetwork,
  registrationStore,
  removePushRegistration,
  type PushDeps,
} from "./registration";
import { createRelayClient, parseRelayOrigin, type RelayFetch } from "./relay";
import { notificationSettingsQuery, setPreviews } from "./settings";

// React Native's fetch takes a mutable RequestInit and does not write it.
const relayFetch: RelayFetch = (url, init) =>
  fetch(url, init as Parameters<typeof fetch>[1]);

/** The relay this build registers with, from EXPO_PUBLIC_RELAY_URL; null turns push off. */
const relayOrigin = parseRelayOrigin(process.env.EXPO_PUBLIC_RELAY_URL);
const registrations = perNetwork();

function pushDeps(
  client: ApiClient,
  origin: string,
  bridge: NativeBridge,
): PushDeps {
  return {
    relay: createRelayClient(origin, relayFetch),
    store: registrationStore(secureStore),
    readToken: async () => (await appPlatform.readPushToken({})).token,
    capability: async () => {
      const result = await client.call(routes.pushCapability, undefined);
      return result.kind === "response" ? result.body : { kind: "unsupported" };
    },
    setRegistration: (request) => appPlatform.setPushRegistration(request),
    clearRegistration: (request) => appPlatform.clearPushRegistration(request),
    registerSource: (request) => bridge.registerSourcePush(request),
  };
}

/**
 * Revokes the network's relay registration and forgets it, after the network's
 * account was unlinked (M10). Runs in the network's registration order, so it
 * cannot interleave with a registration being made.
 */
export async function removeRelayRegistration(
  network: LocalConnection["network"],
): Promise<"removed" | "none"> {
  // The registration record is kept only on Android (C112): iOS has none to clear.
  const clearRegistration = (
    request: r<{ network: LocalConnection["network"] }>,
  ) =>
    Platform.OS === "android"
      ? appPlatform.clearPushRegistration(request)
      : Promise.resolve({ cleared: 0 });
  if (relayOrigin === null) {
    await clearRegistration({ network });
    return "none";
  }
  const deps = {
    clearRegistration,
    relay: createRelayClient(relayOrigin, relayFetch),
    store: registrationStore(secureStore),
  };
  return registrations(network, () => removePushRegistration(deps, network));
}

async function allowNotifications(): Promise<void> {
  if (Platform.OS !== "android" || Platform.Version < 33) return;
  await PermissionsAndroid.request(
    PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
  );
}

/**
 * While signed in, registers this phone for background notifications on
 * Android for each linked connection (plan064 M0): FCM token with the relay,
 * the relay's endpoint with the source. It tries again when a selection
 * change settles, because the API issues a push capability only once this
 * phone is registered (`device_required` before). iOS waits for the Apple
 * Developer Program (C112).
 */
export function usePushRegistration(
  accounts: readonly r<LinkedLocalAccount>[],
  userId: string | null,
): void {
  const { bridge } = useReadModel();
  const connections = useMemo(() => syncedConnections(accounts), [accounts]);
  useEffect(() => {
    if (
      appApi === null ||
      relayOrigin === null ||
      userId === null ||
      Platform.OS !== "android" ||
      connections.length === 0
    )
      return;
    const deps = pushDeps(appApi.client, relayOrigin, bridge);
    const ensure = () => {
      void allowNotifications()
        .then(() =>
          Promise.all(
            connections.map((connection: r<LocalConnection>) =>
              registrations(connection.network, () =>
                ensurePushRegistration(deps, connection),
              ),
            ),
          ),
        )
        .catch((error: unknown) => Sentry.captureException(error));
    };
    ensure();
    return selectionHints.subscribe(ensure);
  }, [bridge, connections, userId]);
}

/** Keeps the notification focus on this screen's chat while the screen is focused (Android, M4b). */
export function useNotificationFocus(chatKey: string | null): void {
  useFocusEffect(
    useCallback(() => {
      if (chatKey === null || Platform.OS !== "android") return undefined;
      return focusChat(appPlatform, chatKey, (error: unknown) =>
        Sentry.captureException(error),
      );
    }, [chatKey]),
  );
}

/** Notification settings exist where the app posts notifications: Android, for now (C112). */
export function useNotificationSettings() {
  return useQuery({
    ...notificationSettingsQuery(appPlatform),
    enabled: Platform.OS === "android",
  });
}

export function useSetPreviews() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (previews: boolean) =>
      setPreviews(appPlatform, client, previews),
  });
}
