import { Stack } from "expo-router";
import { useMemo, useRef } from "react";
import { searchBarColors } from "../../../ui/shell/searchBarColors";
import { useTheme } from "../../../ui/theme/useTheme";
import type { SearchBarControl } from "../use-search-bar";

export type NativeSearchBarProps = {
  placeholder: string;
  bar: SearchBarControl;
  onChangeText: (text: string) => void;
  /** The search key was pressed with this text. */
  onSubmit: (text: string) => void;
  /** The bar was cancelled (iOS Cancel) or closed (Android back). */
  onCancel: () => void;
  /** Android opens its search view as the screen appears, for a screen that is only a search. */
  autoFocus?: boolean | undefined;
};

type Typed = r<{ nativeEvent: { text: string } }>;

/**
 * The platform's own search bar (C132), declared in the screen's navigation
 * bar: UIKit's search bar in the bar on iOS, which activates in place, and the
 * top app bar's search view on Android (`Stack.SearchBar`). It has the
 * system's field, clear button and cancel. Typing reports the text, the
 * search key submits it, and Cancel or Close ends the search.
 *
 * The navigator registers the bar's props as one options object, so the
 * handlers are made once and read the latest props through a ref: new ones on
 * every render would register the bar again on every render.
 */
export function NativeSearchBar(props: r<NativeSearchBarProps>) {
  const theme = useTheme();
  const latest = useRef(props);
  latest.current = props;
  const handlers = useMemo(() => {
    const end = () => {
      latest.current.bar.closed();
      latest.current.onCancel();
    };
    return {
      onFocus: () => latest.current.bar.opened(),
      onOpen: () => latest.current.bar.opened(),
      onCancelButtonPress: end,
      onClose: end,
      onChangeText: (event: Typed) =>
        latest.current.onChangeText(event.nativeEvent.text),
      onSearchButtonPress: (event: Typed) =>
        latest.current.onSubmit(event.nativeEvent.text),
    };
  }, []);
  return (
    <Stack.SearchBar
      ref={props.bar.ref}
      placeholder={props.placeholder}
      autoCapitalize="none"
      hideWhenScrolling={false}
      autoFocus={props.autoFocus}
      {...searchBarColors(theme)}
      {...handlers}
    />
  );
}
