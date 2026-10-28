import type { BarActionsOptions } from "../../controls/BarActions";
import type { ChipBarProps } from "../../controls/ChipBar";
import type { SearchFieldProps } from "../../fields/types";

export type ScreenHeaderProps = {
  title: string;
  /** `large` (the default): the large title, back as a chevron alone (§0 R-8); `inline`: a centred title in the bar. */
  display?: "large" | "inline";
  /**
   * The bar is opaque: the content is a pinned column, not a list that
   * scrolls under the bar (a picker whose search stays at the top), so iOS
   * draws the bar over its own material and the content starts below it,
   * instead of under a transparent bar. Android is the same either way.
   */
  opaque?: boolean;
  /** Search at the top, under the title (§0 R-6). */
  search?: Omit<SearchFieldProps, "placement">;
  /** Filter pills under the search (§0 R-7). */
  filters?: ChipBarProps;
  /**
   * The bar's buttons (`useBarActions`' options), drawn by the header so it
   * can take them away: on Android they give way, with the toolbar, while
   * search is active.
   */
  actions?: BarActionsOptions;
};

/**
 * iOS: a page that opened with its large title already scrolled away (`restAtEnd`, LT-7). `held` while it stays
 * there: the bar is inline from the page's first frame, so its title rides in with the push and does not wait for the
 * system to read the scroll. `released` once the person has scrolled: the large title is the system's again, and the
 * veil keeps the collapsed rule until the bar has been seen tall.
 */
export type RestState = "held" | "released";
