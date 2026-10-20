import type { LocalConnection } from "@common/contracts/connector";
import * as Sentry from "@sentry/react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect } from "react";
import { appApi, secureStore } from "../../api/app";
import type { ApiClient } from "../../api/client";
import { routes } from "../../api/routes";
import type { LinkedLocalAccount } from "../../connectors/runtime";
import { PLATFORM } from "../../lib/platform/platform";
import { appPlatform } from "../../native/app";
import type { NativeBridge } from "../../native/read-model";
import { useReadModel } from "../../native/context";
import { selectionHints } from "../sync/resume";
import { setupReports } from "../sync/setup-reports";
import { ensureAllPush } from "./ensure";
import { focusChat } from "./focus";
import {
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
    PLATFORM === "android"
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

/**
 * While signed in, registers this phone for background notifications on
 * Android for each open connection (plan064 M0): FCM token with the relay,
 * the relay's endpoint with the source. The result is reported as the
 * checklist's push fact (C131). It runs again when a selection change settles,
 * when an account is linked, and whenever the device registered fact turns
 * `done`, because the API issues a push capability only once this phone is
 * registered (`device_required` before). iOS waits for the Apple Developer
 * Program (C112). It does not ask for the notification permission: the first
 * run's "Get a Nudge" step does, once, with the reason.
 */
export function usePushRegistration(
  connections: readonly r<LocalConnection>[],
  accounts: readonly r<LinkedLocalAccount>[],
  userId: string | null,
  deviceRegistered: boolean,
): void {
  const { bridge } = useReadModel();
  useEffect(() => {
    if (
      appApi === null ||
      relayOrigin === null ||
      userId === null ||
      PLATFORM !== "android" ||
      connections.length === 0
    )
      return;
    const deps = pushDeps(appApi.client, relayOrigin, bridge);
    const ensure = () =>
      ensureAllPush(
        deps,
        connections,
        registrations,
        (fact) => setupReports.report(fact),
        (error: unknown) => Sentry.captureException(error),
      );
    void ensure();
    return selectionHints.subscribe(() => void ensure());
  }, [bridge, connections, accounts, userId, deviceRegistered]);
}

/** Keeps the notification focus on this screen's chat while the screen is focused (Android, M4b). */
export function useNotificationFocus(chatKey: string | null): void {
  useFocusEffect(
    useCallback(() => {
      if (chatKey === null || PLATFORM !== "android") return undefined;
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
    enabled: PLATFORM === "android",
  });
}

export function useSetPreviews() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (previews: boolean) =>
      setPreviews(appPlatform, client, previews),
  });
}
