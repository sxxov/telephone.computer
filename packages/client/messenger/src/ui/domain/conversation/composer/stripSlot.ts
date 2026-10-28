import { createContext, type ReactNode } from "react";

/**
 * What the iOS composer lends the reply's strip (OWN-2, T13): the strip, the field and the dock are shapes of one
 * SwiftUI glass container, so the system morphs the strip out of the field and back into it, and the timeline follows
 * the dock's own height. The strip draws nothing in React Native's tree: it places its SwiftUI shape here, and the
 * composer draws it in its host, above the row. Null where there is no such host (Android, a test).
 */
export type StripSlot = {
  /** The row's width in points: the strip is as wide, and lays its parts out in it. */
  width: number;
  /** The id of the host's namespace, which names the strip's glass shape (`glassEffectId`). */
  namespace: string;
  /** Puts the strip's shape in the host, or takes it out (the glass then morphs back into the field). */
  place: (strip: r<ReactNode> | null) => void;
};

export const StripSlotContext = createContext<StripSlot | null>(null);
