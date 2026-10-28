import { AnimatedVisibility, ExitTransition } from "@expo/ui/jetpack-compose";
import { useEffect, useRef, useState, type ReactElement } from "react";
import { Animated } from "react-native";
import { useLoaderVisible } from "../../feedback/useLoaderVisible";
import { MOTION_ROLES } from "../../theme/motion";
import { lastRowCount, rememberRowCount } from "./rowCounts";
import type { NativeSkeletonShape } from "./SkeletonRow";

/** How many placeholder rows stand for the first page when the shape does not say. */
const SKELETON_ROWS = 2;

/**
 * The slots a paged group's first page sits in, and the count it last had: fixed for the group's life, so the slots never
 * change shape when the real count arrives. A group with no row count known (a first-ever read, none remembered) has no
 * slot to hold: after the loader's 300 ms it takes one, the loader row's, in the next place, and the first row or the failed
 * row takes that slot under the loader, which fades out (`LoaderRowCover`).
 */
export function useSlots(
  skeleton: r<NativeSkeletonShape> | undefined,
  waiting: boolean,
): { slots: number; known: number } {
  const [known] = useState(() =>
    skeleton === undefined
      ? 0
      : lastRowCount(skeleton.remember, skeleton.rows ?? SKELETON_ROWS),
  );
  const loaderUp = useLoaderVisible(waiting && known === 0);
  const lone = useRef(false);
  if (waiting && known === 0 && loaderUp) lone.current = true;
  return { known, slots: known === 0 && lone.current ? 1 : known };
}

/** Keeps the group's answer for its next first read (`rowCounts`). */
export function useRememberedCount(
  remember: string | undefined,
  answered: boolean,
  count: number,
): void {
  useEffect(() => {
    if (answered) rememberRowCount(remember, count);
  }, [answered, count, remember]);
}

/**
 * iOS: the list animates what is inserted or removed in the commit that raises the form's epoch, and that commit re-hosts the
 * cover of a row that stays (the anchor row blinked, INSERT-1). So while the cover of the rows that stay is still up, the
 * rows beyond the placeholders wait, and the placeholders that will leave stay as they are with their cover whole; both
 * change once the cover is gone, in a commit of their own, and only those rows take the insert or the removal.
 */
export function useSettling(
  state: r<{
    ios: boolean;
    covered: boolean;
    /** The group drew placeholders while its first page was read. */
    waited: boolean;
    answered: boolean;
    count: number;
    slots: number;
  }>,
) {
  // The cover of a placeholder that is leaving: whole until it goes.
  const whole = useRef(new Animated.Value(1)).current;
  const holding =
    state.ios && state.covered && state.answered && state.count > 0;
  // Android: the placeholders that will not become rows close on the platform's exit and are then taken away.
  const short =
    !state.ios && state.waited && state.answered && state.count < state.slots;
  const [closed, setClosed] = useState(false);
  useEffect(() => {
    if (!short) return undefined;
    const timer = setTimeout(
      () => setClosed(true),
      MOTION_ROLES.duration.closeKept,
    );
    return () => clearTimeout(timer);
  }, [short]);
  const open = holding || (short && !closed);
  return {
    /** How many of the answer's rows are drawn now. */
    shown: holding ? Math.min(state.count, state.slots) : state.count,
    /** How many placeholders still stand for rows that did not come. */
    leaving: open ? Math.max(state.slots - state.count, 0) : 0,
    /** Android: the leaving placeholders are closing. */
    closing: short,
    whole,
  };
}

/**
 * Android: a slot's row closes on the platform's exit when its placeholder will not become a row (a Compose item that is
 * taken away has no exit of its own, so it stays composed, invisible, until it has closed). Every slot is inside one
 * from the first paint, so the one that leaves was composed visible.
 */
export function Closing(
  props: r<{ closing: boolean; children: ReactElement }>,
) {
  return (
    <AnimatedVisibility
      visible={!props.closing}
      exitTransition={ExitTransition.shrinkVertically().plus(
        ExitTransition.fadeOut(),
      )}
    >
      {props.children}
    </AnimatedVisibility>
  );
}
