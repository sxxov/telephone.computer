import { useEffect } from "react";
import { AccessibilityInfo } from "react-native";

/** The system's announcement to a screen reader. */
function announceToScreenReader(message: string): void {
  AccessibilityInfo.announceForAccessibility(message);
}

/**
 * Tells a screen reader a message when it appears: a failure, a status that
 * changed. A line of text that changes is not read by itself on iOS
 * (`accessibilityLiveRegion` is Android-only), so the screen announces it:
 * once for each new message, and nothing when the message clears or there is
 * none. `announce` is the system's unless a test passes its own.
 */
export function useAnnounce(
  message: string | null | undefined,
  announce: (message: string) => void = announceToScreenReader,
): void {
  useEffect(() => {
    if (message === null || message === undefined || message === "") return;
    announce(message);
  }, [message, announce]);
}
