import * as Sentry from "@sentry/react-native";
import { Stack, useNavigation } from "expo-router";
import { useEffect, useMemo, useRef, type ComponentProps } from "react";
import { applySearchGlass } from "../../../modules/search-glass";
import { useTheme } from "../theme/useTheme";
import { searchColors } from "./colors";
import { attachSearch } from "./searchHandle";
import { useEchoedQuery, type SearchState } from "./searchState";
import type { SearchFieldProps } from "./types";

type BarProps = ComponentProps<typeof Stack.SearchBar>;
type BarRef = NonNullable<BarProps["ref"]>;
/** What the native bar can be told to do: focus, blur, set its text, cancel. */
type BarCommands = NonNullable<BarRef["current"]>;
type Typed = r<{ nativeEvent: { text: string } }>;

/**
 * Asks for the system glass on the bar's field (`modules/search-glass`) after the current turn, when UIKit has laid the field out
 * or rebuilt its backing. A build without the module leaves the system's flat fill.
 */
function glassSoon(): void {
  setTimeout(() => {
    applySearchGlass((error: unknown) => {
      Sentry.captureException(error);
    });
  }, 0);
}

/** The stack's events a header's field is kept glass through: the page moving in or out, and taking the focus. */
type Moves = {
  addListener: (
    type: "transitionStart" | "transitionEnd" | "focus",
    listener: () => void,
  ) => () => void;
};

/**
 * UIKit rebuilds the field's backing while the bar moves between pages, and again when the page is back (a push into
 * a chat, the interactive swipe back, a cancelled swipe), with no event of the field's own to tell the page of it: the
 * glass is asked for again as the transition starts and ends and as the screen takes the focus. The native module also
 * hides the returned fill itself as the field is laid out (`GlassBacking`), so this is the catch for a field that was
 * not yet in a window when it was first asked.
 */
function useGlassKeptThroughMoves(): void {
  const navigation = useNavigation<Moves>();
  useEffect(() => {
    const ends = (["transitionStart", "transitionEnd", "focus"] as const).map(
      (type) => navigation.addListener(type, glassSoon),
    );
    return () => {
      for (const end of ends) end();
    };
  }, [navigation]);
}

/**
 * The bar's ref: the bar registers through the navigator, so it fills this in
 * some time after the field is placed; once it does, the screen's handle
 * reaches it.
 */
function useBarRef(handle: SearchFieldProps["handle"]) {
  const latest = useRef(handle);
  latest.current = handle;
  const bar = useRef<r<BarCommands> | null>(null);
  const ref = useMemo(() => {
    return {
      get current() {
        return bar.current;
      },
      set current(next: r<BarCommands> | null) {
        bar.current = next;
        if (next !== null) glassSoon();
        attachSearch(
          latest.current,
          next === null
            ? null
            : { focus: () => next.focus(), blur: () => next.blur() },
        );
      },
    } satisfies BarRef;
  }, []);
  useEffect(() => () => attachSearch(latest.current, null), []);
  return ref;
}

/**
 * iOS, under a large title: the navigation bar's own search field
 * (`Stack.SearchBar`), stacked under the title and kept there at rest
 * (`hideWhenScrolling={false}`; UL-07 measured it 44 pt, 16 pt under the
 * title's baseline and 10 pt above the content). It draws nothing where it is
 * placed: the screen's header draws it. Focusing it hides the bar, so the
 * title gives way to the results, which stay usable (`obscureBackground`
 * off); Cancel ends the search. Its field is the system's own: UIKit draws
 * the stacked field under a large title with its default fill (the tertiary
 * system fill, measured in UL-72's C147-2 check on the Space and Chats pages) and the glass only while search is active or the page pins it,
 * and the bar has no prop for another material. So the app's own Expo module
 * (`modules/search-glass`, UL-72, decision A) gives that field the system's
 * Liquid Glass, as the fields in sheets and pickers have (`GlassPlate`, C147),
 * keeping the bar's collapse, Cancel and first paint; a dev client built before
 * the module keeps the flat fill. A value the app
 * sets (a recent search, an empty query) is written to the bar; its own echo is not.
 */
export function SearchHeaderIos(
  props: r<SearchFieldProps & { state: SearchState }>,
) {
  const bar = useBarRef(props.handle);
  useGlassKeptThroughMoves();
  const colors = searchColors(useTheme(), "header");
  const { state } = props;
  // What the bar shows: the last text it reported, or the last the app wrote to it.
  const inBar = useRef(props.value);
  const query = useEchoedQuery(props.value, state.change);
  useEffect(() => {
    const { text } = query.write;
    if (text === inBar.current) return;
    inBar.current = text;
    void bar.current?.setText(text);
  }, [query.write]);
  const { report } = query;
  const handlers = useMemo(
    () => ({
      // UIKit rebuilds the field's backing when search starts and ends: the glass goes on again.
      onFocus: () => {
        state.begin();
        glassSoon();
      },
      onOpen: () => {
        state.begin();
        glassSoon();
      },
      onCancelButtonPress: () => {
        state.end();
        glassSoon();
      },
      onClose: () => {
        state.end();
        glassSoon();
      },
      onChangeText: (event: Typed) => {
        inBar.current = event.nativeEvent.text;
        report(event.nativeEvent.text);
      },
      onSearchButtonPress: () => state.submit(),
    }),
    [state.begin, state.end, state.submit, report],
  );
  return (
    <Stack.SearchBar
      ref={bar}
      placeholder={props.placeholder}
      placement="stacked"
      hideWhenScrolling={false}
      obscureBackground={false}
      textColor={colors.text}
      // The caret and the close button take the text's own colour, never the system's blue (AD1-1).
      tintColor={colors.text}
      autoCapitalize="none"
      {...handlers}
    />
  );
}
