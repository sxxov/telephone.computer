import type * as SecureStore from "expo-secure-store";
import type { SecretStore } from "./session";

/** The parts of expo-secure-store the app's keychain items use; tests pass a fake. */
export type SecureStoreModule = Pick<
  typeof SecureStore,
  | "AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY"
  | "getItemAsync"
  | "setItemAsync"
  | "deleteItemAsync"
>;

/**
 * Keychain items readable after the first unlock, so background sync can read
 * the session while the phone is locked, and never restored to another device
 * (C102). The default keychain service stays: the native modules read the
 * session under it (ConnectorRuntimeModule.swift, StoredSession.kt).
 */
export function keychainStore(secureStore: r<SecureStoreModule>): SecretStore {
  const options = {
    keychainAccessible: secureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  };
  return {
    getItemAsync: (key: string) => secureStore.getItemAsync(key, options),
    setItemAsync: (key: string, value: string) =>
      secureStore.setItemAsync(key, value, options),
    deleteItemAsync: (key: string) => secureStore.deleteItemAsync(key, options),
  };
}
