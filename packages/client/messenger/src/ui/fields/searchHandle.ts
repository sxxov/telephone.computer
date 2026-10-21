import { useState } from "react";

/** What a screen can ask of its search field from outside it. */
export type SearchHandle = {
  /**
   * Starts search with the cursor in the field: Compose, a link that opens
   * search. Asked before the field is drawn, it waits for the field. Android's
   * Material field takes no focus from outside it (the module has no focus
   * command), so there search starts and a touch on the field brings the
   * keyboard.
   */
  focus(): void;
  /** Takes the keyboard off the field, search staying active: before another screen opens over the results. */
  blur(): void;
};

/** What a drawn field does when its handle is used. */
type Commands = { focus: () => void; blur: () => void };

/** Each handle's way in for the field that holds it, kept out of the handle so a screen cannot reach it. */
const fields = new WeakMap<object, (commands: r<Commands> | null) => void>();

/**
 * A handle on a search field (`SearchField`'s `handle`), kept for the
 * screen's life: `focus` and `blur` reach whichever field holds it.
 */
export function useSearchHandle(): SearchHandle {
  const [handle] = useState(() => {
    let commands: r<Commands> | null = null;
    let waiting = false;
    const made: SearchHandle = {
      focus: () => {
        if (commands === null) waiting = true;
        else commands.focus();
      },
      blur: () => commands?.blur(),
    };
    fields.set(made, (next: r<Commands> | null) => {
      commands = next;
      if (next === null || !waiting) return;
      waiting = false;
      next.focus();
    });
    return made;
  });
  return handle;
}

/** Kit only: a drawn field gives its handle what it can do, once it can (and null when it goes). */
export function attachSearch(
  handle: r<SearchHandle> | undefined,
  commands: r<Commands> | null,
): void {
  if (handle === undefined) return;
  fields.get(handle)?.(commands);
}
