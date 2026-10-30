import { useMemo, useRef } from "react";
import { markFresh } from "./freshRows";

/** Which rows are new at the list's end since it first drew (`markFresh`), by key. */
export function useFreshRows(rows: readonly r<{ key: string }>[]) {
  const seen = useRef(new Map<string, boolean>());
  const started = useRef(false);
  useMemo(() => {
    markFresh(seen.current, rows, started.current);
    started.current = true;
  }, [rows]);
  return seen.current;
}
