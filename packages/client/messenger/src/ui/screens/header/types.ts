import type { BarActionsOptions } from "../../controls/BarActions";
import type { ChipBarProps } from "../../controls/ChipBar";
import type { SearchFieldProps } from "../../fields/types";

export type ScreenHeaderProps = {
  title: string;
  /** `large` (the default): the large title, back as a chevron alone (§0 R-8); `inline`: a centred title in the bar. */
  display?: "large" | "inline";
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
