import { useEffect, useState } from "react";
import { LastKnownStore } from "../data/last-known";

/** The app's one store of what the phone last knew (C146, X1). */
export const lastKnown = new LastKnownStore();

/**
 * A native group's skeleton shape with the number of rows it last answered with (C146): the placeholders of its first
 * read number as many, so the rows that arrive take their places and nothing under the group moves. The count is
 * taken once, when the group is first drawn, and kept on the phone when the read answers.
 */
export function useRememberedShape<
  Shape extends { readonly rows?: number | "unknown" },
>(
  shape: Shape,
  name: string,
  read: r<{ state: string; items: readonly unknown[] }>,
): Shape & { readonly rows: number | "unknown"; readonly remember: string } {
  const [rows] = useState(() => lastKnown.rows(name, shape.rows ?? 1));
  const answered = read.state === "ready" || read.state === "empty";
  const count = read.items.length;
  useEffect(() => {
    if (answered) lastKnown.setRows(name, count);
  }, [answered, count, name]);
  return { ...shape, rows, remember: name };
}

/**
 * A list's count as the screen last read it, to draw until the read answers (C146): "Owner · 4 members" is whole from
 * the first frame, and the number is replaced in place if it changed. `name` keeps it on the phone.
 */
export function useRememberedTally(
  name: string,
  read: r<{ count: number; more: boolean }> | null,
): { count: number; more: boolean } | null {
  const [kept] = useState(() => lastKnown.tally(name));
  const count = read?.count;
  const more = read?.more;
  useEffect(() => {
    if (count !== undefined && more !== undefined)
      lastKnown.setTally(name, { count, more });
  }, [count, more, name]);
  return read ?? kept;
}
