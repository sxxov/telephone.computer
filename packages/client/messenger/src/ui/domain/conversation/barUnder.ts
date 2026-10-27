import {
  createContext,
  useCallback,
  useContext,
  useRef,
  useState,
} from "react";

/**
 * How far the timeline must have scrolled for content to be under the bar: any (a dp or two is a scroll, not a rest
 * that jitters), as the page headers read it.
 */
const UNDER = 1;

/** Whether content is under the conversation's bar, and the timeline's way to tell it. */
type BarUnder = {
  under: boolean;
  /** The timeline's scroll offset, on every scroll event. */
  report: (offset: number) => void;
};

const NONE: BarUnder = { under: false, report: () => undefined };

/** Provided by the conversation's frame; read by the timeline (to report) and by what sits in the bar (to follow). */
export const BarUnderContext = createContext<BarUnder>(NONE);

/**
 * The frame's state of the bar (Android, AD5-4's rule for the conversation): once the timeline has scrolled, content
 * runs under the top app bar, which then steps to its scrolled tone, as M3's does, so the edge where messages are cut
 * is the bar's own and never an invisible one (the art director's check of AD4-19). It re-renders only when the
 * timeline crosses the threshold. On iOS the system's edge effect fades what is under the bar: nothing is kept.
 */
export function useBarUnderState(android: boolean): BarUnder {
  const [under, setUnder] = useState(false);
  const live = useRef(false);
  const report = useCallback((offset: number) => {
    const lifted = offset > UNDER;
    if (lifted === live.current) return;
    live.current = lifted;
    setUnder(lifted);
  }, []);
  return android ? { under, report } : NONE;
}

/** Whether content is under the conversation's bar: what in the bar takes the bar's scrolled tone follows it. */
export function useBarUnder(): boolean {
  return useContext(BarUnderContext).under;
}
