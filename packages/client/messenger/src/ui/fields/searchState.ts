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

/** What the app last wrote to a native field that keeps its own text, and how often the field was drawn afresh. */
export type FieldWrite = { readonly text: string; readonly drawn: number };

/**
 * The query a native field that keeps its own text is given. The field
 * reports each change, and the app echoes each one back as its value: an
 * echo is never written to the field, however late it comes, because the
 * write lands after the field has moved on and would undo what was typed
 * since (fast typing lost letters this way). A value the field did not
 * report (an empty query after Cancel, a recent search chosen) is the app's
 * own and is written. A write the field's `value` cannot carry, because it
 * is the text written last time, draws the field afresh instead (`drawn`, its
 * key), as `redraw` does to drop the field's focus.
 */
export function useEchoedQuery(
  value: string,
  onChange: (query: string) => void,
): {
  write: FieldWrite;
  report: (query: string) => void;
  redraw: () => void;
} {
  const waiting = useRef<string[]>([]);
  // What the field holds as far as the app knows: what it reported last, or what was written to it.
  const held = useRef(value);
  const written = useRef(value);
  const latest = useRef(onChange);
  latest.current = onChange;
  const [write, setWrite] = useState<FieldWrite>({ text: value, drawn: 0 });
  useEffect(() => {
    const echo = waiting.current.indexOf(value);
    if (echo >= 0) {
      waiting.current = waiting.current.slice(echo + 1);
      return;
    }
    waiting.current = [];
    if (value === held.current) return;
    const again = value === written.current;
    held.current = value;
    written.current = value;
    setWrite((last: FieldWrite) => ({
      text: value,
      drawn: again ? last.drawn + 1 : last.drawn,
    }));
  }, [value]);
  const moves = useMemo(
    () => ({
      report: (query: string) => {
        waiting.current.push(query);
        held.current = query;
        latest.current(query);
      },
      redraw: () => {
        held.current = written.current;
        setWrite((last: FieldWrite) => ({ ...last, drawn: last.drawn + 1 }));
      },
    }),
    [],
  );
  return { write, ...moves };
}
