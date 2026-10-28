import { entry } from "../entry";
import type { CataloguePage } from "../types";
import { LoaderPage, RevealPage, SkeletonPage } from "./loadingPages";
import { InsertsPage } from "./insertsPage";
import { InsertsShrinkPage } from "./insertsShrinkPage";
import { InsertsUnknownPage } from "./insertsUnknownPage";
import { PendingRowsPage, PendingSlotsPage } from "./pendingPage";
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
  entry("spinner", "Spinner", ["Spinner", "SpinnerView"], SpinnerPage),
  entry(
    "skeleton",
    "Skeleton and shimmer",
    ["Skeleton", "Shimmer"],
    SkeletonPage,
  ),
  entry("loader", "Loader", ["Loader"], LoaderPage),
  entry("reveal", "Reveal", ["Reveal"], RevealPage),
  entry(
    "pending",
    "Pending slots",
    ["Pending", "ArrivalInk"],
    PendingSlotsPage,
  ),
  entry("pending-rows", "Pending rows", [], PendingRowsPage, "form"),
  entry("inserts", "Inserts", [], InsertsPage, "form"),
  entry("inserts-shrink", "Inserts (shrinking)", [], InsertsShrinkPage, "form"),
  entry(
    "inserts-unknown",
    "Inserts (unknown count)",
    [],
    InsertsUnknownPage,
    "form",
  ),
  entry("step-progress", "Step progress", ["StepProgress"], StepProgressPage),
  entry("page-dots", "Page dots", ["PageDots"], PageDotsPage),
];
