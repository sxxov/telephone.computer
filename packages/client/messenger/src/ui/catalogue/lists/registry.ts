import { entry } from "../entry";
import type { CataloguePage } from "../types";
import {
  EmptyStatePage,
  FormRowPage,
  FormSectionPage,
  LetterIndexPage,
  ListSectionPage,
  ListStatusPage,
  PagedSectionPage,
  RowPage,
  SelectionMarkPage,
} from "./pages";

/** The pages of `src/ui/lists` (UL-08's stub facades; UL-12 fills them). */
export const LIST_PAGES: readonly CataloguePage[] = [
  entry("row", "Row", ["Row"], RowPage),
  entry("form-row", "Form row", ["FormRow"], FormRowPage, "form"),
  entry(
    "form-section",
    "Form section",
    ["FormSection"],
    FormSectionPage,
    "form",
  ),
  entry("list-section", "List section", ["ListSection"], ListSectionPage),
  entry(
    "selection-mark",
    "Selection mark",
    ["SelectionMark"],
    SelectionMarkPage,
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
