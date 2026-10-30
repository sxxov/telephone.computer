import { useFocusEffect, useNavigation } from "expo-router";
import { useCallback, useEffect } from "react";
import type { EndAnchor } from "./end-anchor";

/** The part of a screen's navigation that reports its going. */
type Leaving = {
  addListener(
    name: string,
    run: (event: { data?: { closing?: boolean } }) => void,
  ): () => void;
};

/**
 * The menu's lifted copy of the sheet's message is let go as the screen is left, from the start of its going: it is a window of its own over
 * the app, and stayed over the chat list when a screen was left soon after Reply (W4-SHEET-3). A screen is left three ways, and each has its
 * own first sign: popped (the back button, a gesture: `transitionStart` closing, long before `beforeRemove`, which comes as the transition
 * ends, and `blur`, which a popped screen never gets), covered by another (`blur`), or removed with no transition (`beforeRemove`). The
 * focus effect's cleanup and the list's unmount follow as the last word.
 */
export function useReleaseOnBlur(anchor: r<Pick<EndAnchor, "release">>): void {
  useFocusEffect(useCallback(() => () => anchor.release(), [anchor]));
  const navigation = useNavigation() as unknown as Leaving;
  useEffect(() => {
    const release = () => anchor.release();
    const stops = [
      navigation.addListener("transitionStart", (event) => {
        if (event.data?.closing === true) release();
      }),
      navigation.addListener("blur", release),
      navigation.addListener("beforeRemove", release),
    ];
    return () => stops.forEach((stop) => stop());
  }, [anchor, navigation]);
}
