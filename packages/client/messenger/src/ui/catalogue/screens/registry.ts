import { entry } from "../entry";
import type { CataloguePage } from "../types";
import {
  FlowPagePage,
  FormScreenPage,
  ListScreenPage,
  ScreenHeaderPage,
  SelectionBarPage,
  SheetScreenPage,
} from "./pages";

/** The pages of `src/ui/screens` (UL-08's stub facades; UL-16 fills them). */
export const SCREEN_PAGES: readonly CataloguePage[] = [
  entry("screen-header", "Screen header", ["ScreenHeader"], ScreenHeaderPage),
  entry("list-screen", "List screen", ["ListScreen"], ListScreenPage, "screen"),
  entry("form-screen", "Form screen", ["FormScreen"], FormScreenPage, "screen"),
  entry("flow-page", "Flow page", ["FlowPage"], FlowPagePage, "screen"),
  entry(
    "sheet-screen",
    "Sheet screen",
    ["SheetScreen"],
    SheetScreenPage,
    "screen",
  ),
  entry("selection-bar", "Selection bar", ["SelectionBar"], SelectionBarPage),
];
