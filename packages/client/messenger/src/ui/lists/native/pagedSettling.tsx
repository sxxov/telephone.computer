import {
  AnimatedVisibility,
  Box,
  ExitTransition,
} from "@expo/ui/jetpack-compose";
import { useEffect, useRef, useState, type ReactElement } from "react";
import { Animated } from "react-native";
import { useLoaderVisible } from "../../feedback/useLoaderVisible";
import { MOTION_ROLES } from "../../theme/motion";
import { lastRowCount, rememberRowCount } from "./rowCounts";
import type { NativeSkeletonShape } from "./SkeletonRow";

/** How many placeholder rows stand for the first page when the shape does not say. */
const SKELETON_ROWS = 2;

/**
 * The slots a paged group's first page sits in, fixed for the group's life, so the slots never change shape when the real
 * count arrives. A group with a row count (remembered, or declared: 0 is a count) holds that many. A group that never
 * answered (`rows: "unknown"`) may have none, so it holds one slot, the loader row's, from its first frame: the cell, its
 * separator and a row's height, under an opaque cover so nothing of the placeholder shows; only the loader's indicator and
 * words wait for the loader's 300 ms (`loaderUp`). The first row or the failed row takes the slot, and a group that
 * answers with none closes it.
 */
export function useSlots(
  skeleton: r<NativeSkeletonShape> | undefined,
  waiting: boolean,
): { slots: number; unknown: boolean; loaderUp: boolean } {
  const [known] = useState(() =>
    skeleton === undefined
      ? 0
      : lastRowCount(skeleton.remember, skeleton.rows ?? SKELETON_ROWS),
  );
  const unknown = known === "unknown";
  const loaderUp = useLoaderVisible(waiting && unknown);
  return { slots: unknown ? 1 : known, unknown, loaderUp };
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
    if (!short) {
      setClosed(false);
      return undefined;
    }
    const timer = setTimeout(
      () => setClosed(true),
      MOTION_ROLES.duration.closeKept,
    );
    return () => clearTimeout(timer);
  }, [short]);
  // Android keeps the closed placeholders in the list, at no height: a Compose lazy list keys its items by position, so one
  // taken out of the middle shows the items after it a frame stale (a heading drawn twice, DR LOADER-1).
  const open = holding || short;
  return {
    /** How many of the answer's rows are drawn now. */
    shown: holding ? Math.min(state.count, state.slots) : state.count,
    /** How many placeholders still stand for rows that did not come. */
    leaving: open ? Math.max(state.slots - state.count, 0) : 0,
    /** Android: the leaving placeholders are closing. */
    closing: short,
    /** Android: the leaving placeholders have closed and take no room (the section counts its corners without them). */
    closed: short && closed,
    whole,
  };
}

/**
 * Android: a slot's row closes on the platform's exit when its placeholder will not become a row (a Compose item that is
 * taken away has no exit of its own, so it stays composed, invisible, until it has closed). Every slot is inside one
 * from the first paint, so the one that leaves was composed visible. It stays in the list after it has closed (`gone`,
 * which the section reads to leave it out of its corners); a read asked again opens it with the placeholder.
 */
export function Closing(
  props: r<{ closing: boolean; gone: boolean; children: ReactElement }>,
) {
  // The exit's last pixels would draw as a loose line under the card: the content is taken out once it is that short.
  const [sliver, setSliver] = useState(false);
  useEffect(() => {
    if (!props.closing) {
      setSliver(false);
      return undefined;
    }
    const timer = setTimeout(
      () => setSliver(true),
      MOTION_ROLES.duration.closeSliver,
    );
    return () => clearTimeout(timer);
  }, [props.closing]);
  return (
    <AnimatedVisibility
      visible={!props.closing}
      exitTransition={ExitTransition.shrinkVertically().plus(
        ExitTransition.fadeOut(),
      )}
    >
      {sliver ? <Box>{null}</Box> : props.children}
    </AnimatedVisibility>
  );
}
