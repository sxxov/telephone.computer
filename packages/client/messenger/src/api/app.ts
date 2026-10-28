import Constants from "expo-constants";
import * as SecureStore from "expo-secure-store";
import { keychainStore } from "../auth/keychain";
import { createSessionCookies, type SessionCookies } from "../auth/session";
import { createApiClient, type ApiClient, type ApiFetch } from "./client";
import { createApiEvents } from "./events";

/** The configured API origin: HTTPS, or plain HTTP on this machine only. */
function parseControlOrigin(configured: string | undefined) {
  if (configured === undefined || configured === "") return null;
  const url = new URL(configured);
  const local =
    url.protocol === "http:" &&
    (url.hostname === "localhost" || url.hostname === "127.0.0.1");
  if (
    (url.protocol !== "https:" && !local) ||
    url.username !== "" ||
    url.password !== "" ||
    url.pathname !== "/" ||
    url.search !== "" ||
    url.hash !== ""
  )
    throw new Error("Invalid EXPO_PUBLIC_CONTROL_URL");
  return url.origin;
}

// Background work (M3) reads the session too, so it stays readable while the
// device is locked after the first unlock.
export const secureStore = keychainStore(SecureStore);

// React Native's fetch takes a mutable RequestInit and does not write it.
const nativeFetch: ApiFetch = (url, init) =>
  fetch(url, init as Parameters<typeof fetch>[1]);

export type AppApi = {
  readonly origin: string;
  readonly client: ApiClient;
  readonly cookies: SessionCookies;
};

/** The build's version, as the app's config says it. */
export const APP_VERSION = Constants.expoConfig?.version ?? "0.0.0";

export const apiEvents = createApiEvents();

function createAppApi(): AppApi | null {
  const origin = parseControlOrigin(process.env.EXPO_PUBLIC_CONTROL_URL);
  if (origin === null) return null;
  const cookies = createSessionCookies(secureStore, origin, Date.now);
  return {
    origin,
    cookies,
    client: createApiClient({
      origin,
      appVersion: APP_VERSION,
      fetch: nativeFetch,
      cookies,
      onEvent: apiEvents.emit,
    }),
  };
}

/** The API this build talks to, or null when no control URL was configured. */
export const appApi = createAppApi();
