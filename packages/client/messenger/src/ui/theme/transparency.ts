/** The part of React Native's AccessibilityInfo the store needs. */
export type TransparencyInfo = {
  isReduceTransparencyEnabled(): Promise<boolean>;
  addEventListener(
    event: "reduceTransparencyChanged",
    handler: (reduced: boolean) => void,
  ): { remove(): void };
};

/** What `useSyncExternalStore` reads. */
export type TransparencyStore = {
  subscribe: (listener: () => void) => () => void;
  /** True until the system says otherwise: opaque surfaces are always safe. */
  getSnapshot: () => boolean;
};

/**
 * Whether the person asked the system to reduce transparency. It starts
 * reading at once, so it is usually settled before the first screen draws;
 * until then surfaces are opaque. A change event is newer than a read that
 * was still on its way and wins over it. The store lives as long as the app.
 */
export function createTransparencyStore(
  info: TransparencyInfo,
  onError: (error: unknown) => void,
): TransparencyStore {
  let reduced = true;
  let changed = false;
  const listeners = new Set<() => void>();
  const set = (value: boolean) => {
    if (value === reduced) return;
    reduced = value;
    for (const listener of listeners) listener();
  };
  info.addEventListener("reduceTransparencyChanged", (value: boolean) => {
    changed = true;
    set(value);
  });
  info.isReduceTransparencyEnabled().then(
    (value: boolean) => {
      if (!changed) set(value);
    },
    // Without the setting glass stays off rather than risk contrast.
    onError,
  );
  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => reduced,
  };
}
