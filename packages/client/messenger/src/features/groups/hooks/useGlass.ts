import {
  isGlassEffectAPIAvailable,
  isLiquidGlassAvailable,
} from "expo-glass-effect";
import { useEffect, useState } from "react";
import { AccessibilityInfo, Platform } from "react-native";

/**
 * Whether native glass may be drawn: iOS 26 glass (U03), unless the person
 * asked the system to reduce transparency.
 */
export function useGlass(): boolean {
  const [allowed, setAllowed] = useState(false);
  useEffect(() => {
    if (
      Platform.OS !== "ios" ||
      !isGlassEffectAPIAvailable() ||
      !isLiquidGlassAvailable()
    )
      return;
    let active = true;
    let changed = false;
    const subscription = AccessibilityInfo.addEventListener(
      "reduceTransparencyChanged",
      (reduced: boolean) => {
        changed = true;
        if (active) setAllowed(!reduced);
      },
    );
    void AccessibilityInfo.isReduceTransparencyEnabled()
      .then((reduced: boolean) => {
        if (active && !changed) setAllowed(!reduced);
      })
      .catch((error: unknown) => {
        // Without the setting, glass stays off rather than risk contrast.
        if (active && !changed) setAllowed(false);
        if (!(error instanceof Error)) throw error;
      });
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);
  return allowed;
}
