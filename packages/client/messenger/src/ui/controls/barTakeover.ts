/**
 * Another bar (selection mode's) that takes the screen's bar over for a
 * while: it sets its own title and hides back, and the navigator keeps those
 * options after it goes. When the last one leaves, every title place
 * (`useBarTitle`) sets its screen's options again, so the chat's title and
 * back come back. Only the screen on top takes the bar: a bar that stays
 * mounted under a screen opened over it has left (see `SelectionBar`), so it
 * never keeps the count above zero for the screen that ended its own takeover.
 */
const takeovers = { count: 0, listeners: new Set<() => void>() };

/** Selection mode's bar (`SelectionBar`) takes the bar over while its screen is on top, and gives it back as it goes or is covered. */
export const barTakeover = {
  enter(): void {
    takeovers.count += 1;
  },
  leave(): void {
    takeovers.count = Math.max(0, takeovers.count - 1);
    if (takeovers.count > 0) return;
    for (const listener of takeovers.listeners) listener();
  },
  /** Listens for the last takeover to end; returns how to stop. */
  watch(listener: () => void): () => void {
    takeovers.listeners.add(listener);
    return () => {
      takeovers.listeners.delete(listener);
    };
  },
};
