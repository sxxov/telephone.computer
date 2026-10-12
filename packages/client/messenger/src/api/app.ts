import Constants from "expo-constants";
import * as SecureStore from "expo-secure-store";
import {
  createSessionCookies,
  type SecretStore,
  type SessionCookies,
} from "../auth/session";
import type { CookieClient } from "../data/control";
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
const keychain = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};
const secureStore: SecretStore = {
  getItemAsync: (key: string) => SecureStore.getItemAsync(key, keychain),
  setItemAsync: (key: string, value: string) =>
    SecureStore.setItemAsync(key, value, keychain),
  deleteItemAsync: (key: string) => SecureStore.deleteItemAsync(key, keychain),
};

// React Native's fetch takes a mutable RequestInit and does not write it.
const nativeFetch: ApiFetch = (url, init) =>
  fetch(url, init as Parameters<typeof fetch>[1]);

export type AppApi = {
  readonly origin: string;
  readonly client: ApiClient;
  readonly cookies: SessionCookies;
  /** The session cookie for the legacy /v1 screens until M2b–M2e replace them. */
  readonly cookieClient: CookieClient;
};

export const apiEvents = createApiEvents();

function createAppApi(): AppApi | null {
  const origin = parseControlOrigin(process.env.EXPO_PUBLIC_CONTROL_URL);
  if (origin === null) return null;
  const cookies = createSessionCookies(secureStore, origin, Date.now);
  return {
    origin,
    cookies,
    cookieClient: { getCookie: () => cookies.header() },
    client: createApiClient({
      origin,
      appVersion: Constants.expoConfig?.version ?? "0.0.0",
      fetch: nativeFetch,
      cookies,
      onEvent: apiEvents.emit,
    }),
  };
}

/** The API this build talks to, or null when no control URL was configured. */
export const appApi = createAppApi();
