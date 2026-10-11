import { expoClient } from "@better-auth/expo/client";
import { createAuthClient } from "better-auth/react";
import * as SecureStore from "expo-secure-store";

const configuredOrigin = process.env.EXPO_PUBLIC_CONTROL_URL;

export const controlOrigin = (() => {
  if (configuredOrigin === undefined || configuredOrigin === "") return null;
  const url = new URL(configuredOrigin);
  if (
    (url.protocol !== "https:" &&
      !(
        url.protocol === "http:" &&
        (url.hostname === "localhost" || url.hostname === "127.0.0.1")
      )) ||
    url.username !== "" ||
    url.password !== "" ||
    url.pathname !== "/" ||
    url.search !== "" ||
    url.hash !== ""
  ) {
    throw new Error("Invalid EXPO_PUBLIC_CONTROL_URL");
  }
  return url.origin;
})();

export const authClient =
  controlOrigin === null
    ? null
    : createAuthClient({
        baseURL: controlOrigin,
        plugins: [
          expoClient({
            scheme: "telephone-computer",
            storagePrefix: `telephone-computer_${new URL(controlOrigin).host.replaceAll(":", "_")}`,
            storage: SecureStore,
          }),
        ],
      });

export type ConfiguredAuthClient = NonNullable<typeof authClient>;
