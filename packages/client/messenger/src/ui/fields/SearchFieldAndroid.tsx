import { useEffect, useRef, useState } from "react";
import {
  BackHandler,
  Keyboard,
  Pressable,
  View,
  type ImageSourcePropType,
} from "react-native";
import { SearchFieldView } from "../../../modules/material-expressive";
import { NativeHost } from "../components/NativeHost";
import { Icon } from "../primitives/Icon";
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

/** The field's own glyphs at the button size: search, and clear. */
function useGlyphs() {
  const glyph = useTheme().size.icon.button.glyph;
  const search = useNativeSymbol("search", glyph, "foreground");
  const clear = useNativeSymbol("close", glyph, "foreground");
  return { leading: uriOf(search.android), clear: uriOf(clear.android) };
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
 * Android, in every placement: the module's 48 dp Material search field
 * (UL-07; M3's bar is 56, §0 R-6) drawn where it is placed, on the inset fill
 * of its surface, with its clear button. A touch on it starts search; while
 * search is active the back arrow covers its search glyph, which (like
 * Back) ends it: the query empties and the field is drawn afresh, which drops
 * its focus and the keyboard.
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
  const [drawn, setDrawn] = useState(0);
  const leave = () => {
    Keyboard.dismiss();
    setDrawn((count: number) => count + 1);
    state.end();
  };
  useBackLeaves(state.active, leave);
  // The module's field takes no focus from outside it: the handle starts search, and a touch brings the keyboard.
  const { handle } = props;
  useEffect(() => {
    attachSearch(handle, { focus: state.begin, blur: Keyboard.dismiss });
    return () => attachSearch(handle, null);
  }, [handle, state.begin]);
  const size = theme.size.control.search;
  return (
    <View style={placement} onTouchStart={state.begin}>
      <NativeHost matchContents={{ vertical: true }} minHeight={size}>
        <SearchFieldView
          key={drawn}
          value={query.shown}
          placeholder={props.placeholder}
          searchIcon={glyphs.leading}
          clearIcon={glyphs.clear}
          clearDescription={FIELD_WORDS.clear}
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
      {state.active ? (
        // The back arrow over the field's leading glyph, in the field's own fill and capsule end. The module's
        // view does not redraw its icon when the image changes (UriIcon keeps its first bitmap), so the arrow is
        // drawn here; the field keeps its focus and keyboard.
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={FIELD_WORDS.leave}
          onPress={leave}
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            width: size,
            height: size,
            borderRadius: theme.radius.control,
            backgroundColor: colors.container,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Icon name="back" size="button" />
        </Pressable>
      ) : null}
    </View>
  );
}
