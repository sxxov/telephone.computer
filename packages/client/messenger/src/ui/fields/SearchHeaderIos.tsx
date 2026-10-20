import { Stack } from "expo-router";
import { useEffect, useMemo, useRef, type ComponentProps } from "react";
import { useEchoedQuery, type SearchState } from "./searchState";
import type { SearchFieldProps } from "./types";

type BarProps = ComponentProps<typeof Stack.SearchBar>;
/** What the native bar can be told to do: focus, blur, set its text, cancel. */
type BarCommands = NonNullable<NonNullable<BarProps["ref"]>["current"]>;
type Typed = r<{ nativeEvent: { text: string } }>;

/**
 * iOS, under a large title: the navigation bar's own search field
 * (`Stack.SearchBar`), stacked under the title and kept there at rest
 * (`hideWhenScrolling={false}`; UL-07 measured it 44 pt, 16 pt under the
 * title's baseline and 10 pt above the content). It draws nothing where it is
 * placed: the screen's header draws it. Focusing it hides the bar, so the
 * title gives way to the results, which stay usable (`obscureBackground`
 * off); Cancel ends the search. The system's own colours (§0 R-2: bars keep
 * their materials). A value the app sets (a recent search, an empty query) is
 * written to the bar; its own echo is not.
 */
export function SearchHeaderIos(
  props: r<SearchFieldProps & { state: SearchState }>,
) {
  const bar = useRef<BarCommands | null>(null);
  const { state } = props;
  // What the bar shows: the last text it reported, or the last the app wrote to it.
  const inBar = useRef(props.value);
  const query = useEchoedQuery(props.value, state.change);
  useEffect(() => {
    if (query.shown === inBar.current) return;
    inBar.current = query.shown;
    void bar.current?.setText(query.shown);
  }, [query.shown]);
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
    <Stack.SearchBar
      ref={bar}
      placeholder={props.placeholder}
      placement="stacked"
      hideWhenScrolling={false}
      obscureBackground={false}
      autoCapitalize="none"
      {...handlers}
    />
  );
}
