import { useCallback, useEffect, useRef, useState } from "react";
import {
  BackHandler,
  Keyboard,
  View,
  type ImageSourcePropType,
} from "react-native";
import { SearchFieldView } from "../../../modules/material-expressive";
import { NativeHost } from "../primitives/NativeHost";
import { useLayout } from "../primitives/layout";
import { useNativeSymbol } from "../symbols";
import { useTheme } from "../theme/useTheme";
import { searchColors } from "./colors";
import { FIELD_WORDS } from "./copy";
import { attachSearch } from "./searchHandle";
import { useEchoedQuery, type SearchState } from "./searchState";
import type { SearchFieldProps } from "./types";

/** The file a Material Symbol was drawn to, as the module's icon props take it ("" until drawn). */
function uriOf(source: r<ImageSourcePropType> | null): string {
  return source !== null && typeof source === "object" && "uri" in source
    ? (source.uri ?? "")
    : "";
}

/** The field's own glyphs at the button size: search, the back arrow that ends search, and clear. */
function useGlyphs() {
  const glyph = useTheme().size.icon.button.glyph;
  const search = useNativeSymbol("search", glyph, "primary");
  const back = useNativeSymbol("back", glyph, "primary");
  const clear = useNativeSymbol("close", glyph, "primary");
  return {
    search: uriOf(search.android),
    back: uriOf(back.android),
    clear: uriOf(clear.android),
  };
}

/** While search is active, Android's Back leaves it (as the arrow does) before it leaves the screen. */
function useBackLeaves(active: boolean, leave: () => void) {
  const latest = useRef(leave);
  latest.current = leave;
  useEffect(() => {
    if (!active) return undefined;
    const listener = BackHandler.addEventListener("hardwareBackPress", () => {
      latest.current();
      return true;
    });
    return () => listener.remove();
  }, [active]);
}

/**
 * The request for the cursor the module's field is drawn with: a counter that
 * counts for the drawing of the field it was asked in, so a field drawn afresh
 * (Cancel drops its focus that way) does not take the cursor back.
 */
function useFocusRequest(drawn: number): {
  request: number;
  ask: () => void;
} {
  const latest = useRef(drawn);
  latest.current = drawn;
  const [asked, setAsked] = useState({ count: 0, drawn });
  const ask = useCallback(
    () =>
      setAsked((before) => ({
        count: before.count + 1,
        drawn: latest.current,
      })),
    [],
  );
  return { request: asked.drawn === drawn ? asked.count : 0, ask };
}

/**
 * Android, in every placement: the module's 48 dp Material search field
 * (UL-07; M3's bar is 56, §0 R-6) drawn where it is placed, on the inset fill
 * of its surface, with its clear button. A touch on it starts search; while
 * search is active its leading glyph is the back arrow, a button that (like
 * Back) ends it: the query empties and the field is drawn afresh, which drops
 * its focus and the keyboard. A screen's handle focuses it through the
 * module's focus request, which brings the keyboard.
 */
export function SearchFieldAndroid(
  props: r<SearchFieldProps & { state: SearchState }>,
) {
  const theme = useTheme();
  const { state } = props;
  const placement = useLayout(props.layout);
  const glyphs = useGlyphs();
  const query = useEchoedQuery(props.value, state.change);
  const colors = searchColors(theme, props.placement);
  const focus = useFocusRequest(query.write.drawn);
  const leave = () => {
    Keyboard.dismiss();
    query.redraw();
    state.end();
  };
  useBackLeaves(state.active, leave);
  const { handle } = props;
  const { ask } = focus;
  useEffect(() => {
    attachSearch(handle, {
      focus: () => {
        state.begin();
        ask();
      },
      blur: Keyboard.dismiss,
    });
    return () => attachSearch(handle, null);
  }, [handle, state.begin, ask]);
  return (
    <View style={placement} onTouchStart={state.begin}>
      <NativeHost
        matchContents={{ vertical: true }}
        minHeight={theme.size.control.search}
      >
        <SearchFieldView
          key={query.write.drawn}
          focusRequest={focus.request}
          value={query.write.text}
          placeholder={props.placeholder}
          searchIcon={state.active ? glyphs.back : glyphs.search}
          clearIcon={glyphs.clear}
          clearDescription={FIELD_WORDS.clear}
          // While search is active the leading glyph is a button that ends it.
          {...(state.active
            ? {
                leadingDescription: FIELD_WORDS.leave,
                onLeadingPress: leave,
              }
            : {})}
          containerColor={colors.container}
          contentColor={colors.text}
          placeholderColor={colors.placeholder}
          iconColor={colors.icon}
          onQueryChange={(event: r<{ nativeEvent: { query: string } }>) =>
            query.report(event.nativeEvent.query)
          }
          onQuerySubmit={state.submit}
        />
      </NativeHost>
    </View>
  );
}
