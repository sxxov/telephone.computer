import type { Stack } from "expo-router";
import { useMemo, useRef, useState, type ComponentProps } from "react";

type BarProps = ComponentProps<typeof Stack.SearchBar>;
/** The ref the native bar fills in, and what it can be told to do (focus, blur, set its text, cancel). */
type BarRef = NonNullable<BarProps["ref"]>;
type BarCommands = NonNullable<BarRef["current"]>;

/** What a screen holds of its native search bar: whether it is open, and what to tell it. */
export type SearchBarControl = {
  readonly ref: BarRef;
  /** The bar is open: its field has been focused (iOS) or the search view expanded (Android), and not cancelled since. */
  readonly active: boolean;
  /** The bar reports that it opened. */
  readonly opened: () => void;
  /** The bar reports that it was cancelled or closed. */
  readonly closed: () => void;
  focus(): void;
  blur(): void;
  /** Puts text in the bar's field, as when a recent search is chosen. */
  setText(text: string): void;
};

/**
 * Holds the native search bar (C132) of a screen. The bar is the system's, in
 * the navigation bar, so it is told what to do through the ref it fills in,
 * and it says what happened through the events `NativeSearchBar` passes on.
 * With `focusOnAttach` it is focused the moment it appears, which is when
 * the screen is only a search (a search of one chat, a link to `/search`).
 *
 * Everything but `active` keeps its identity from one render to the next: the
 * navigator takes the bar's options as they are given, and new functions
 * every render would register them again every render.
 */
export function useSearchBar(
  options: r<{ focusOnAttach: boolean }>,
): SearchBarControl {
  const [active, setActive] = useState(false);
  const attached = useRef<r<BarCommands> | null>(null);
  const pending = useRef(options.focusOnAttach);
  const handle = useMemo(
    () => ({
      ref: {
        get current() {
          return attached.current;
        },
        set current(next: r<BarCommands> | null) {
          attached.current = next;
          if (next !== null && pending.current) {
            pending.current = false;
            next.focus();
          }
        },
      } satisfies BarRef,
      opened: () => setActive(true),
      closed: () => setActive(false),
      // Before the bar is attached (Android declares it when asked), it takes focus as it attaches.
      focus: () => {
        if (attached.current === null) pending.current = true;
        else attached.current.focus();
      },
      blur: () => attached.current?.blur(),
      setText: (text: string) => attached.current?.setText(text),
    }),
    [],
  );
  return { ...handle, active };
}
