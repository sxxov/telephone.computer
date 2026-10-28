import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { HIDDEN } from "../primitives/a11y";
import { MOTION_ROLES } from "../theme/motion";
import { loaderState, type LoaderTimes } from "./loaderGate";
import { Spinner, type SpinnerProps } from "./Spinner";

type LoaderProps = SpinnerProps & {
  /** Waiting for something now: the region's data, or an action in flight. */
  busy: boolean;
};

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

/**
 * The loader (OWN-6, T13), for a region whose shape is unknown or an action in
 * flight (a Try again, a sheet's body, a button's pending state); content whose
 * shape is known shows a skeleton instead. iOS's spinner, Android's M3
 * Expressive loading indicator (`Spinner`). It keeps its room whether or not it
 * is showing, so its coming and going moves nothing.
 */
export function Loader(props: r<LoaderProps>) {
  const visible = useLoaderVisible(props.busy);
  const { busy: _busy, ...spinner } = props;
  return (
    <View style={{ opacity: visible ? 1 : 0 }} {...(visible ? {} : HIDDEN)}>
      <Spinner {...spinner} />
    </View>
  );
}
