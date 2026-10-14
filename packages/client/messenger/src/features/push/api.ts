import type { LocalConnection } from "@common/contracts/connector";
import * as Sentry from "@sentry/react-native";
import { useEffect, useMemo } from "react";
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
import {
  ensurePushRegistration,
  perNetwork,
  registrationStore,
  type PushDeps,
} from "./registration";
import { createRelayClient, parseRelayOrigin, type RelayFetch } from "./relay";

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
    registerSource: (request) => bridge.registerSourcePush(request),
  };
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
