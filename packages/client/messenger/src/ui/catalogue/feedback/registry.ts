import { entry } from "../entry";
import type { CataloguePage } from "../types";
import {
  CalloutPage,
  PageDotsPage,
  ProgressPage,
  SpinnerPage,
  StepProgressPage,
} from "./pages";

/** The pages of `src/ui/feedback` (UL-08's stub facades; UL-15 fills them). */
export const FEEDBACK_PAGES: readonly CataloguePage[] = [
  entry("callout", "Callout", ["Callout"], CalloutPage),
  entry("progress", "Progress", ["Progress"], ProgressPage),
  entry("spinner", "Spinner", ["Spinner"], SpinnerPage),
  entry("step-progress", "Step progress", ["StepProgress"], StepProgressPage),
  entry("page-dots", "Page dots", ["PageDots"], PageDotsPage),
];
