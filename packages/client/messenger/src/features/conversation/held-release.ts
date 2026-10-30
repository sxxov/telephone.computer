import { useFocusEffect } from "expo-router";
import { useCallback } from "react";
import type { EndAnchor } from "./end-anchor";

/**
 * The menu's lifted copy of the sheet's message is let go as the screen is left, from the start of its going: it is a window of its own over
 * the app, and stayed over the chat list when a screen was left soon after Reply (W4-SHEET-3).
 */
export function useReleaseOnBlur(anchor: r<Pick<EndAnchor, "release">>): void {
  useFocusEffect(useCallback(() => () => anchor.release(), [anchor]));
}
