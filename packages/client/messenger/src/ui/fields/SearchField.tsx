import { useTheme } from "../theme/useTheme";
import { SearchFieldAndroid } from "./SearchFieldAndroid";
import { SearchFieldIos } from "./SearchFieldIos";
import { SearchHeaderIos } from "./SearchHeaderIos";
import { useSearchState } from "./searchState";
import type { SearchFieldProps } from "./types";

export type { SearchFieldProps } from "./types";

/**
 * One search field per platform (§0 R-6), controlled, in three placements.
 * iOS: under a large title it is the navigation bar's stacked search, which
 * the header draws (nothing is drawn where it is placed); in a sheet or above
 * a picker it is drawn in place with the same look. Android: the 48 dp
 * Material field drawn in place everywhere; under a large title the screen
 * template puts it under the title. One active state on both: focusing starts
 * search (`onActiveChange(true)`), so the screen gives the title's and pills'
 * room to results; Cancel (iOS) or the back arrow in the field (Android, and
 * Back) ends it, empties the query and calls `onCancel`.
 */
export function SearchField(props: r<SearchFieldProps>) {
  const theme = useTheme();
  const state = useSearchState(props);
  if (theme.platform === "android")
    return <SearchFieldAndroid {...props} state={state} />;
  if (props.placement === "header")
    return <SearchHeaderIos {...props} state={state} />;
  return <SearchFieldIos {...props} state={state} />;
}
