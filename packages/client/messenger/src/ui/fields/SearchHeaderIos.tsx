import { Stack } from "expo-router";
import type { ColorValue } from "react-native";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
} from "react";
import { systemTimers } from "../../timers";
import { useTheme } from "../theme/useTheme";
import { reapplied } from "./barFill";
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
 * When, after search starts, the kit gives the field its fill again: the
 * system draws its own glass over the field while the bar opens and the
 * keyboard rises (about a third of a second, longer with the keyboard), and
 * each of these moments is one the system may have drawn last.
 */
const REAPPLY_AT_MS = [120, 300, 600, 1000] as const;

/**
 * The field's fill: the kit's, and while search is active the same fill given
 * again at `REAPPLY_AT_MS` (alternating with its twin, so each is a change the
 * native bar acts on), so the active field is the flat inset grey of the field
 * at rest, never the system's rimmed white glass (AD1-1). One-shot timers
 * after an event, not polling.
 */
function useBarFill(fill: r<ColorValue>, active: boolean): ColorValue {
  const [step, setStep] = useState(0);
  useEffect(() => {
    if (!active) {
      setStep(0);
      return undefined;
    }
    const cancels = REAPPLY_AT_MS.map((ms: number, index: number) =>
      systemTimers.after(ms, () => setStep(index + 1)),
    );
    return () => {
      for (const cancel of cancels) cancel();
    };
  }, [active]);
  return step % 2 === 1 ? reapplied(fill) : fill;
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
  const fill = useBarFill(colors.container, state.active);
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
    <Stack.SearchBar
      ref={bar}
      placeholder={props.placeholder}
      placement="stacked"
      hideWhenScrolling={false}
      obscureBackground={false}
      barTintColor={fill}
      textColor={colors.text}
      // The caret and the close button take the text's own colour, never the system's blue (AD1-1).
      tintColor={colors.text}
      autoCapitalize="none"
      {...handlers}
    />
  );
}
