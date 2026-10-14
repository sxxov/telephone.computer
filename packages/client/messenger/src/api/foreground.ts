/** The part of React Native's AppState the app listens to; tests pass a fake. */
export interface AppStateEvents {
  addEventListener(
    type: "change",
    listener: (state: string) => void,
  ): { remove(): void };
}

/**
 * TanStack Query's focus follows the app (`focusManager.setEventListener`):
 * focused while active, so stale server data refetches when the app returns
 * to the foreground.
 */
export function appStateFocus(appState: AppStateEvents) {
  return (setFocused: (focused?: boolean) => void): (() => void) => {
    const subscription = appState.addEventListener("change", (state: string) =>
      setFocused(state === "active"),
    );
    return () => subscription.remove();
  };
}

/** Runs `task` now and each time the app returns to the foreground. */
export function onStartAndForeground(
  appState: AppStateEvents,
  task: () => void,
): () => void {
  task();
  const subscription = appState.addEventListener("change", (state: string) => {
    if (state === "active") task();
  });
  return () => subscription.remove();
}
