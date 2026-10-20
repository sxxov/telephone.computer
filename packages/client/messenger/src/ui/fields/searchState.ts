import { useEffect, useMemo, useRef, useState } from "react";
import type { SearchFieldProps } from "./types";

/** What a search field holds of its search: whether it is active, and the moves that start and end it. */
export type SearchState = {
  readonly active: boolean;
  /** The field was focused or typed in: search starts, once. */
  readonly begin: () => void;
  /** Cancel or the back arrow: the query empties, search ends and the screen hears it. */
  readonly end: () => void;
  /** The field reports what was typed. */
  readonly change: (query: string) => void;
  /** The keyboard's search key. */
  readonly submit: () => void;
};

/**
 * The one active state of a search field, on both platforms: focusing or
 * typing starts it, Cancel (iOS) or the back arrow (Android) ends it, empties
 * the query and tells the screen (`onCancel`, `onActiveChange`). The moves keep
 * their identity from one render to the next and call the latest props, so a
 * navigator that takes them as options registers them once.
 */
export function useSearchState(props: r<SearchFieldProps>): SearchState {
  const latest = useRef(props);
  latest.current = props;
  const live = useRef(false);
  const [active, setActive] = useState(false);
  const moves = useMemo(() => {
    const set = (next: boolean) => {
      if (live.current === next) return;
      live.current = next;
      setActive(next);
      latest.current.onActiveChange?.(next);
    };
    return {
      begin: () => set(true),
      end: () => {
        if (latest.current.value !== "") latest.current.onChange("");
        set(false);
        latest.current.onCancel?.();
      },
      change: (query: string) => {
        latest.current.onChange(query);
        if (query !== "") set(true);
      },
      submit: () => latest.current.onSubmit?.(),
    };
  }, []);
  return { active, ...moves };
}

/**
 * The query a native field that keeps its own text is given: the app's value,
 * except the app's echo of what the field reported, which would undo what was
 * typed since. An echo is let through only once it is the latest text the
 * field reported, so the field never hears a stale one; any other value (an
 * empty query after Cancel, a recent search chosen) is written to the field.
 */
export function useEchoedQuery(
  value: string,
  onChange: (query: string) => void,
): { shown: string; report: (query: string) => void } {
  const waiting = useRef<string[]>([]);
  const latest = useRef(onChange);
  latest.current = onChange;
  const [shown, setShown] = useState(value);
  useEffect(() => {
    const echo = waiting.current.indexOf(value);
    if (echo < 0) {
      waiting.current = [];
      setShown(value);
      return;
    }
    waiting.current = waiting.current.slice(echo + 1);
    if (waiting.current.length === 0) setShown(value);
  }, [value]);
  const report = useMemo(
    () => (query: string) => {
      waiting.current.push(query);
      latest.current(query);
    },
    [],
  );
  return { shown, report };
}
