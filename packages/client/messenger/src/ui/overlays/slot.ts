/**
 * One overlay's current request, shared between the service a screen calls
 * and the host mounted once at the root. A newer request replaces the one
 * shown, as the system's own alerts do.
 */
type Slot<T> = {
  show(value: T): void;
  clear(): void;
  /** Calls `listener` now and on every change; returns the way to stop. */
  subscribe(listener: (value: T | null) => void): () => void;
};

export function createSlot<T>(): Slot<T> {
  let current: T | null = null;
  const listeners = new Set<(value: T | null) => void>();
  const tell = () => {
    for (const listener of listeners) listener(current);
  };
  return {
    show(value) {
      current = value;
      tell();
    },
    clear() {
      current = null;
      tell();
    },
    subscribe(listener) {
      listeners.add(listener);
      listener(current);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
