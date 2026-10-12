import type { ApiEvent } from "./client";

type Listener = (event: r<ApiEvent>) => void;

/** Fans API events (session ended, upgrade required) out to the screens. */
export function createApiEvents() {
  const listeners = new Set<Listener>();
  return {
    emit: (event: r<ApiEvent>) => {
      for (const listener of listeners) listener(event);
    },
    subscribe: (listener: Listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
