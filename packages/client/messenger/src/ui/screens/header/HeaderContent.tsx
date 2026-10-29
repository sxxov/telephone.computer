import { useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { SearchField } from "../../fields/SearchField";
import { Text } from "../../primitives/Text";
import { screenMargin } from "../../theme/layout";
import type { Theme } from "../../theme/theme";
import { useTheme } from "../../theme/useTheme";
import { Filters } from "./Filters";
import type { HeaderState } from "./state";
import type { ScreenHeaderProps } from "./types";

type ContentProps = {
  header: ScreenHeaderProps;
  state: HeaderState;
  /** Inside a native form, which already keeps its content in the margins. */
  inForm?: boolean;
  /**
   * iOS: the page keeps its rows, and so its pills, under the search results while search is active (`SearchLayer`), so
   * the pills stay: taking them away at once moved the rows up under the fade (W5-home).
   */
  kept?: boolean;
};

/**
 * The gap from the title's line box to the first control under it: with the room under the title's baseline it
 * draws 16 from the baseline, a little more than the 16 between one control and the next, so the title is the
 * element set apart most (AD0-16, R3-14).
 */
function titleGap(theme: r<Theme>): number {
  return theme.layout.headerTitleToControl;
}

/** The gap above the pills as drawn: from the search field, from the title, or none at the top. */
function pillsGap(theme: r<Theme>, search: boolean, title: boolean): number {
  const gap = search
    ? theme.layout.headerControlGap
    : title
      ? titleGap(theme)
      : 0;
  return Math.max(0, gap - theme.layout.pillsBarRoom);
}

/** The gap under the last control as drawn, to the list: the pills' bar is padded, a search field is not. */
function listGap(theme: r<Theme>, pills: boolean): number {
  const gap = theme.layout.headerToList;
  return pills ? Math.max(0, gap - theme.layout.pillsBarRoom) : gap;
}

/**
 * Android: the whole stack in content, under the top app bar: the large
 * title in `screenTitle` (headlineMedium 28/36, the same role on every
 * large-title page, R3-11) at the title margin, the 48 dp search field 16 dp
 * under the title's baseline (`headerTitleToControl` from its line box), the
 * pills `headerControlGap` under the field, and `headerToList` under the
 * last of them, every gap as drawn between the controls' own edges (the
 * pills' bar's invisible touch room is taken off, AD0-16). While search is active the title and pills give way, and the
 * field moves to the top: the toolbar is hidden then (`HeaderBar`), so the
 * field sits under the status bar.
 */
function AndroidHeader(props: r<ContentProps>) {
  const theme = useTheme();
  const { top } = useSafeAreaInsets();
  const page = screenMargin(
    theme.layout.screenMargins,
    useWindowDimensions().width,
  );
  const margins = props.inForm === true ? { title: 0, list: 0 } : page;
  const { header, state } = props;
  const title = header.display !== "inline" && !state.searching;
  const search = state.search !== undefined;
  const pills = header.filters !== undefined && !state.searching;
  if (!title && !search && !pills) return null;
  const { layout } = theme;
  return (
    <View
      style={{
        paddingTop: layout.item + (state.searching ? top : 0),
        paddingBottom: listGap(theme, pills),
      }}
    >
      {title ? (
        <View
          onLayout={state.onTitleLayout}
          style={{ paddingHorizontal: margins.title }}
        >
          <Text textStyle="screenTitle" heading>
            {header.title}
          </Text>
        </View>
      ) : null}
      {state.search === undefined ? null : (
        <View
          style={{
            marginTop: title ? titleGap(theme) : 0,
            paddingHorizontal: margins.list,
          }}
        >
          <SearchField {...state.search} placement="header" />
        </View>
      )}
      {pills && header.filters !== undefined ? (
        <View style={{ marginTop: pillsGap(theme, search, title) }}>
          <Filters bar={header.filters} />
        </View>
      ) : null}
    </View>
  );
}

/**
 * iOS: the system bar draws the large title and the stacked search, and the
 * content starts under the field (16 pt under the title's baseline without
 * one); the pills are the content's first block, with `headerToList` under
 * them as drawn. They give way while search is active, unless the page keeps
 * them under its results (`kept`).
 */
function IosHeader(props: r<ContentProps>) {
  const theme = useTheme();
  const { header, state } = props;
  if (header.filters === undefined || (state.searching && props.kept !== true))
    return null;
  return (
    <View style={{ paddingBottom: listGap(theme, true) }}>
      <Filters bar={header.filters} />
    </View>
  );
}

/**
 * The content part of the header stack (bar, large title, search, pills,
 * then content), above a page's first row: what the platform's bar does not
 * draw itself. It scrolls with the page, or stays over a list container.
 */
export function HeaderContent(props: r<ContentProps>) {
  const theme = useTheme();
  return theme.platform === "android" ? (
    <AndroidHeader {...props} />
  ) : (
    <IosHeader {...props} />
  );
}
