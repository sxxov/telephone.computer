import { useEffect, useRef, useState } from "react";
import { MOTION_ROLES } from "../theme/motion";
import { loaderState, type LoaderTimes } from "./loaderGate";

/**
 * Whether a loader is showing, by the rule of `loaderGate`: it comes up only
 * once the wait has lasted 300 ms, and stays at least 500 ms once it has. It
 * wakes itself when the answer will change, and never polls.
 *
 * It looks again one turn after its timer fires: a wait that ended while the
 * JavaScript thread was busy has its answer queued behind the timer (both were
 * due in the same stall), and a loader that came up for a wait already over was
 * seen on Android for a 0.2 s wait. The turn lets the answer render first, and
 * the rule reads the wait's state then, by its own elapsed time.
 */
export function useLoaderVisible(busy: boolean): boolean {
  const times = useRef<LoaderTimes>({ busySince: null, shownSince: null });
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = () => {
      const state = loaderState(
        busy,
        times.current,
        Date.now(),
        MOTION_ROLES.loading.loader,
      );
      times.current = state.times;
      setVisible(state.visible);
      if (state.recheckIn !== null)
        timer = setTimeout(() => {
          timer = setTimeout(look, 0);
        }, state.recheckIn);
    };
    look();
    return () => clearTimeout(timer);
  }, [busy]);
  return visible;
}
