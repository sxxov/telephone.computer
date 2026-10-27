import { entry } from "../entry";
import type { CataloguePage } from "../types";
import { LoaderPage, RevealPage, SkeletonPage } from "./loadingPages";
import {
  CalloutPage,
  PageDotsPage,
  ProgressPage,
  SpinnerPage,
  StepProgressPage,
} from "./pages";

/** The pages of `src/ui/feedback`, with the private renderers each facade draws through. */
export const FEEDBACK_PAGES: readonly CataloguePage[] = [
  entry("callout", "Callout", ["Callout", "CalloutPicture"], CalloutPage),
  entry("progress", "Progress", ["Progress", "Bar"], ProgressPage),
  entry("spinner", "Spinner", ["Spinner"], SpinnerPage),
  entry(
    "skeleton",
    "Skeleton and shimmer",
    ["Skeleton", "Shimmer"],
    SkeletonPage,
  ),
  entry("loader", "Loader", ["Loader"], LoaderPage),
  entry("reveal", "Reveal", ["Reveal"], RevealPage),
  entry("step-progress", "Step progress", ["StepProgress"], StepProgressPage),
  entry("page-dots", "Page dots", ["PageDots"], PageDotsPage),
];
