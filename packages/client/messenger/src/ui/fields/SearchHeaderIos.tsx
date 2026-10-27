import { Stack } from "expo-router";
import { useEffect, useMemo, useRef, type ComponentProps } from "react";
import {
  SearchBarFillView,
  searchBarFillAvailable,
} from "../../../modules/search-bar-fill";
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
 * off); Cancel ends the search. Its field takes the kit's search fill and
 * text colour (the pure inset grey, §0 R-2), so it is the same flat capsule
 * as the fields drawn in sheets and pickers, never a rimmed glass one beside
 * a flat one (§0 R-6, AD0-1). A value the app sets (a recent search, an
 * empty query) is written to the bar; its own echo is not.
 */
export function SearchHeaderIos(
  props: r<SearchFieldProps & { state: SearchState }>,
) {
  const bar = useBarRef(props.handle);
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
      onFocus: state.begin,
      onOpen: state.begin,
      onCancelButtonPress: state.end,
      onClose: state.end,
      onChangeText: (event: Typed) => {
        inBar.current = event.nativeEvent.text;
        report(event.nativeEvent.text);
      },
      onSearchButtonPress: () => state.submit(),
    }),
    [state.begin, state.end, state.submit, report],
  );
  return (
    <>
      <Stack.SearchBar
        ref={bar}
        placeholder={props.placeholder}
        placement="stacked"
        hideWhenScrolling={false}
        obscureBackground={false}
        barTintColor={colors.container}
        textColor={colors.text}
        // The caret and the close button take the text's own colour, never the system's blue (AD1-1).
        tintColor={colors.text}
        autoCapitalize="none"
        {...handlers}
      />
      {searchBarFillAvailable() ? (
        // Keeps the field on that fill whenever the system draws its glass over it: as search starts, and as a scrolled page pins the field (AD1-1, AD1-26).
        <SearchBarFillView
          fill={colors.container}
          pointerEvents="none"
          style={{ position: "absolute", width: 0, height: 0 }}
        />
      ) : null}
    </>
  );
}
