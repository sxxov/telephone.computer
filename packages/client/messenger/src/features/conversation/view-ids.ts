/**
 * A message's reactions capsule hangs under its bubble, outside the view the
 * iOS long-press menu lifts: the menu finds it by this `nativeID` to lift it
 * with the bubble and hide it with the original (AD5-9).
 */
export function reactionsViewId(messageId: string): string {
  return `reactions:${messageId}`;
}

/** The composer's dock: the menu opens above it, never over the composer (AD5-11). */
export const COMPOSER_DOCK_ID = "composer-dock";
