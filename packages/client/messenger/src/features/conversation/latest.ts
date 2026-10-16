import { useLayoutEffect, useRef } from "react";

/**
 * The latest value of something that changes every render (the composer's
 * model), for callbacks that must keep one identity so the timeline's rows are
 * not drawn again at every keystroke.
 */
export function useLatest<T>(value: T): { readonly current: T } {
  const ref = useRef(value);
  useLayoutEffect(() => {
    ref.current = value;
  });
  return ref;
}
