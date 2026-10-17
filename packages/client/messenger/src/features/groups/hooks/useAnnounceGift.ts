import { useEffect } from "react";
import { AccessibilityInfo } from "react-native";
import { giftLabel } from "../gift";

/** The part of React Native's `AccessibilityInfo` that speaks. */
interface Announcer {
  readonly announceForAccessibility: (text: string) => void;
}

/**
 * Speaks the gift's final total once, when the count has risen to it: the count itself is silent (it is no live
 * region), so a screen reader hears the whole gift one time, never the numbers on the way.
 */
export function useAnnounceGift(
  credits: number,
  shown: number,
  announcer: Announcer = AccessibilityInfo,
): void {
  const done = credits > 0 && shown === credits;
  useEffect(() => {
    if (done) announcer.announceForAccessibility(giftLabel(credits));
  }, [done, credits, announcer]);
}
