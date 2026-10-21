import { entry } from "../entry";
import type { CataloguePage } from "../types";
import { ActionAreaPage, UseBarActionsPage } from "./bar";
import { ButtonPage, IconButtonPage, LinkTextPage } from "./buttons";
import {
  ChipBarPage,
  ChipPage,
  SegmentedControlPage,
  SwitchPage,
} from "./pills";

/** The pages of `src/ui/controls`: every component, each variant and state. */
export const CONTROL_PAGES: readonly CataloguePage[] = [
  entry("button", "Button", ["Button"], ButtonPage),
  entry(
    "icon-button",
    "Icon button",
    ["IconButton", "SwiftIconButton"],
    IconButtonPage,
  ),
  entry("link-text", "Link text", ["LinkText"], LinkTextPage),
  entry("bar-actions", "Bar actions", ["useBarActions"], UseBarActionsPage),
  entry(
    "action-area",
    "Action area",
    ["ActionArea", "ActionAreaScope"],
    ActionAreaPage,
    "screen",
  ),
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
