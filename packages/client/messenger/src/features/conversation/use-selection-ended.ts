import { useEffect } from "react";

/**
 * Calls `onEnded` when a selection that was on comes to an end: it goes off,
 * or the component that holds it goes while it is on. Android's selection mode
 * takes the conversation's bar over (its title, its back, its Search) and the
 * bar must be put back whole however the selection ends, a reaction, the close
 * button or an action (AD5-10).
 */
export function useSelectionEnded(
  selecting: boolean,
  onEnded: () => void,
): void {
  useEffect(() => (selecting ? onEnded : undefined), [selecting]);
}
