/**
 * The stack's events a screen listens to (`transitionEnd`), as the router
 * mocks stand them in: each listener by event name, gone when it unsubscribes.
 * A test fires one by calling the listener recorded here.
 */
export const transitions = new Map<string, (event: unknown) => void>();

/** `navigation.addListener`, recording the listener in `transitions`. */
export function addListener(
  type: string,
  listener: (event: unknown) => void,
): () => void {
  transitions.set(type, listener);
  return () => transitions.delete(type);
}

/** `useNavigation()` of a screen at this place in its stack, with the stack's events. */
export function stackNavigation(
  stack: r<{ index: number; canGoBack: boolean }>,
) {
  return {
    getState: () => ({ index: stack.index }),
    canGoBack: () => stack.canGoBack,
    addListener,
  };
}
