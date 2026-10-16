import * as Sentry from "@sentry/react-native";
import {
  isGlassEffectAPIAvailable,
  isLiquidGlassAvailable,
} from "expo-glass-effect";
import { useSyncExternalStore } from "react";
import { AccessibilityInfo, Platform } from "react-native";
import { selectTheme, type Theme } from "./theme";
import {
  createTransparencyStore,
  type TransparencyStore,
} from "./transparency";

const ALWAYS_OPAQUE: TransparencyStore = {
  subscribe: () => () => undefined,
  getSnapshot: () => true,
};

let store: TransparencyStore | undefined;

/** Only iOS 26 draws Liquid Glass; elsewhere the setting is moot. */
function transparencyStore(): TransparencyStore {
  store ??=
    Platform.OS === "ios" &&
    isGlassEffectAPIAvailable() &&
    isLiquidGlassAvailable()
      ? createTransparencyStore(AccessibilityInfo, (error: unknown) => {
          Sentry.captureException(error);
        })
      : ALWAYS_OPAQUE;
  return store;
}

/**
 * The theme of this platform: iOS system colours with native Liquid Glass
 * (opaque under Reduce Transparency), Android Material 3 tonal surfaces.
 */
export function useTheme(): Theme {
  const current = transparencyStore();
  const reduced = useSyncExternalStore(
    current.subscribe,
    current.getSnapshot,
    current.getSnapshot,
  );
  return selectTheme(Platform.OS, !reduced);
}
