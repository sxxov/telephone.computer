import { entry } from "../entry";
import type { CataloguePage } from "../types";
import {
  ActionAreaPage,
  ButtonPage,
  ChipBarPage,
  ChipPage,
  IconButtonPage,
  LinkTextPage,
  SegmentedControlPage,
  SwitchPage,
  UseBarActionsPage,
} from "./pages";

/** The pages of `src/ui/controls` (UL-08's stub facades; UL-11 fills them). */
export const CONTROL_PAGES: readonly CataloguePage[] = [
  entry("button", "Button", ["Button"], ButtonPage),
  entry("icon-button", "Icon button", ["IconButton"], IconButtonPage),
  entry("link-text", "Link text", ["LinkText"], LinkTextPage),
  entry("bar-actions", "Bar actions", ["useBarActions"], UseBarActionsPage),
  entry("action-area", "Action area", ["ActionArea"], ActionAreaPage, "screen"),
  entry("chip", "Chip", ["Chip"], ChipPage),
  entry("chip-bar", "Chip bar", ["ChipBar"], ChipBarPage),
  entry("switch", "Switch", ["Switch"], SwitchPage),
  entry(
    "segmented-control",
    "Segmented control",
    ["SegmentedControl"],
    SegmentedControlPage,
  ),
];
