import { entry } from "../entry";
import type { CataloguePage } from "../types";
import {
  EmptyStatePage,
  FormRowPage,
  FormSectionPage,
  ListStatusPage,
  PagedSectionPage,
} from "./pages";
import { FormBlockPage } from "./blockPage";
import { LetterIndexPage } from "./letterIndexPage";
import { GroupedListPage } from "./groupedPage";
import { ListSectionPage, RowPage, SelectionMarkPage } from "./rowPages";
import { RowSkeletonPage } from "./skeletonPage";

/** The pages of `src/ui/lists`: every component, density and state (UL-12). */
export const LIST_PAGES: readonly CataloguePage[] = [
  // The row's private parts (its group frame and its swipe) are drawn on its page.
  entry(
    "row",
    "Row",
    ["Row", "RowFrame", "SwipeRow", "TitleAccount"],
    RowPage,
    "form",
  ),
  entry(
    "row-skeleton",
    "Row skeleton",
    ["RowSkeleton", "MemoryRowSkeleton"],
    RowSkeletonPage,
  ),
  entry("form-row", "Form row", ["FormRow"], FormRowPage, "form"),
  entry(
    "form-section",
    "Form section",
    ["FormSection"],
    FormSectionPage,
    "form",
  ),
  entry("form-block", "Form block", ["FormBlock"], FormBlockPage, "form"),
  entry(
    "list-section",
    "List section",
    ["ListSection"],
    ListSectionPage,
    "form",
  ),
  entry(
    "grouped-list",
    "Grouped list",
    ["GroupedList", "ListHeader", "ListFooter"],
    GroupedListPage,
    "form",
  ),
  entry(
    "selection-mark",
    "Selection mark",
    ["SelectionMark"],
    SelectionMarkPage,
    "form",
  ),
  entry(
    "paged-section",
    "Paged section",
    ["PagedSection"],
    PagedSectionPage,
    "form",
  ),
  entry("list-status", "List status", ["ListStatus"], ListStatusPage),
  entry("empty-state", "Empty state", ["EmptyState"], EmptyStatePage),
  entry("letter-index", "Letter index", ["LetterIndex"], LetterIndexPage),
];
