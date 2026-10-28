import type { ReactElement } from "react";

/**
 * How the route draws a page. `scroll`: the page's content in a scroll view
 * under the platform's bar. `form`: a native form, which scrolls itself
 * (`FormScreen`), under the form bar. `grouped`: a scroll page on the grouped page tone, edge to edge, under the form bar,
 * for what lives on a grouped page (the profile's action tiles). `screen`: a whole screen that sets its
 * own bar, as a first-run page does.
 */
export type CatalogueFrame = "scroll" | "form" | "grouped" | "screen";

/**
 * One catalogue page: the variants and states of one kit component (or of
 * the few that are always used together), drawn live on the device. A page is
 * a route (`ui-catalogue/<slug>`), so a capture of it needs no navigation.
 */
export type CataloguePage = {
  /** The route segment: the kebab-case of the page's first component, `primary-button`. */
  slug: string;
  /** What the index and the bar call it. */
  title: string;
  /** The kit exports this page draws, by name; the coverage test checks each is a real export of the folder. */
  covers: readonly string[];
  frame?: CatalogueFrame;
  /** The page's content, with the state its demos need. */
  Content: () => ReactElement;
};

/** The pages of one kit folder (`src/ui/<folder>`), from that folder's registry. */
export type CatalogueFolder = {
  /** The kit folder's name: `components`, `form`, `shell`. */
  folder: string;
  pages: readonly CataloguePage[];
};
