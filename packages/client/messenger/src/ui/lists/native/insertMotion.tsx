import { AnimatedVisibility, EnterTransition } from "@expo/ui/jetpack-compose";
import { VStack } from "@expo/ui/swift-ui";
import {
  Animation,
  animation,
  onAppear,
  opacity,
} from "@expo/ui/swift-ui/modifiers";
import {
  createContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
} from "react";
import { useReducedMotionNow } from "../../feedback/motionPreference";
import { MOTION_ROLES, seconds } from "../../theme/motion";

/**
 * The kit's one insert transition (T13's correction rule): a row or a section
 * that arrives while its form is on screen keeps the rows above it where they
 * are and grows on one short spring (`MOTION_ROLES.duration.insert`, 300 ms or
 * less) while its content fades in, so nothing below it moves in one frame.
 * Rows and sections there at the form's first paint, and the placeholders that
 * become real rows in their slots, are not inserts and draw at once.
 *
 * iOS: the form's SwiftUI list animates what is inserted into it only when the
 * commit that inserts it also changes an animated value of the whole list (an
 * animation modifier on a section does not reach its rows): the form's epoch.
 * A row or section arriving in view is held back one commit and drawn in the
 * commit that raises the epoch (`SectionNative`). Android: the rows are Compose
 * items, which do not animate their arrival; a late item is wrapped in
 * `AnimatedVisibility` that opens two frames after it is composed (an
 * animation started in the commit that creates its view runs on a view that is
 * not on screen yet).
 * An iOS row that arrives in view draws no content for the first third of the spring (`EnteringRow`): the rows below
 * are still moving out of its way, and content drawn at once would show over them (INSERT-1).
 * Reduce Motion: iOS inserts at once; Android fades without growing.
 */

/** What a form tells its sections, so each can tell whether it arrives in view. */
export type FormInserts = {
  /** The form has had a section on screen for two frames: a section that mounts now arrives in view. */
  settled: () => boolean;
  /** A section mounted: starts the two frames after which the form is settled. */
  seen: () => void;
  /** A section is about to draw in view: raises the form's epoch, in the commit that draws it (iOS). */
  announce: () => void;
};

const NEVER_SETTLED: FormInserts = {
  settled: () => false,
  seen: () => undefined,
  announce: () => undefined,
};

/** The form around a section; outside a form, every section is there from the start. */
export const FormInsertsContext = createContext<FormInserts>(NEVER_SETTLED);

/** The form's side: what its sections ask, and the epoch its list animates on. */
export function useFormInserts(): { inserts: FormInserts; epoch: number } {
  const [epoch, setEpoch] = useState(0);
  const settled = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );
  const inserts = useMemo<FormInserts>(
    () => ({
      settled: () => settled.current,
      seen: () => {
        if (settled.current || timer.current !== null) return;
        timer.current = setTimeout(() => {
          settled.current = true;
        }, MOTION_ROLES.loading.nativeStart);
      },
      announce: () => setEpoch((was: number) => was + 1),
    }),
    [],
  );
  return { inserts, epoch };
}

/** iOS: the list's change of `value` (the form's epoch) animates on the insert spring. */
export { useInsertSpring as useInsertAnimation } from "../../feedback/arrival";

/**
 * iOS: one row that arrived in view (`IosSection`), its content invisible until the rows below have started to clear
 * its place, then fading in over `loading.reveal`. It stays wrapped for as long as it lives, so it is never mounted
 * again. Under Reduce Motion the row inserts at once and is drawn as it is.
 */
export function EnteringRow(props: r<{ children: ReactElement }>) {
  const reduced = useReducedMotionNow();
  const [shown, setShown] = useState(false);
  const appeared = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    // The row's own appearance starts the wait (the native insert comes after the commit that creates it); this is the latest it shows if that is never reported.
    const latest = setTimeout(
      () => setShown(true),
      MOTION_ROLES.duration.insertGuard,
    );
    return () => {
      clearTimeout(latest);
      if (appeared.current !== null) clearTimeout(appeared.current);
    };
  }, []);
  const onShown = () => {
    if (appeared.current !== null) return;
    appeared.current = setTimeout(
      () => setShown(true),
      MOTION_ROLES.duration.insertShow,
    );
  };
  if (reduced === true) return props.children;
  return (
    <VStack
      alignment="leading"
      spacing={0}
      modifiers={[
        opacity(shown ? 1 : 0),
        animation(
          Animation.smooth({ duration: seconds(MOTION_ROLES.loading.reveal) }),
          shown,
        ),
        onAppear(onShown),
      ]}
    >
      {props.children}
    </VStack>
  );
}

/** Android: what the items of a list have been, so an item that was not there is an insert. */
type Seen = { known: Set<string>; entering: Set<string> };

/**
 * Android: which of a section's items arrive in view. The items there at its
 * first render are not inserts unless the section itself mounted after its
 * form settled (then all of them are); an item that appears later is. Once an
 * insert, an item stays wrapped for as long as it lives, so it is never
 * mounted again.
 */
export function useEntering(
  keys: readonly string[],
  late: boolean,
): (key: string) => boolean {
  const [seen] = useState<Seen>(() => ({
    known: new Set(keys),
    entering: new Set(late ? keys : []),
  }));
  for (const key of keys) {
    if (seen.known.has(key)) continue;
    seen.known.add(key);
    seen.entering.add(key);
  }
  return (key: string) => seen.entering.has(key);
}

/** Android: one item that arrives in view, opening on the platform's spring with its content fading in. */
export function InsertedItem(props: r<{ children: ReactElement }>) {
  const reduced = useReducedMotionNow();
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const timer = setTimeout(
      () => setShown(true),
      MOTION_ROLES.loading.nativeStart,
    );
    return () => clearTimeout(timer);
  }, []);
  return (
    <AnimatedVisibility
      visible={shown}
      enterTransition={
        reduced === true
          ? EnterTransition.fadeIn()
          : EnterTransition.expandVertically().plus(EnterTransition.fadeIn())
      }
    >
      {props.children}
    </AnimatedVisibility>
  );
}
