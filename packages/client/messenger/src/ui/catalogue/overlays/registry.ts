import { entry } from "../entry";
import type { CataloguePage } from "../types";
import {
  ContextMenuPage,
  DialogHostPage,
  InfoPopoverPage,
  MenuPage,
  SheetPage,
  SnackbarHostPage,
} from "./pages";
import { InlineSnackbarPage } from "./standing";

/** The pages of `src/ui/overlays`: menus, the long press, the popover, the sheet and the services (UL-14). */
export const OVERLAY_PAGES: readonly CataloguePage[] = [
  entry("menu", "Menu", ["Menu"], MenuPage),
  entry("context-menu", "Context menu", ["ContextMenu"], ContextMenuPage),
  entry("info-popover", "Info popover", ["InfoPopover"], InfoPopoverPage),
  entry("sheet", "Sheet", ["Sheet"], SheetPage),
  entry("dialog-host", "Dialogs", ["DialogHost", "dialogs"], DialogHostPage),
  entry(
    "snackbar-host",
    "Snackbar",
    ["SnackbarHost", "snackbar"],
    SnackbarHostPage,
  ),
  entry(
    "inline-snackbar",
    "Standing notice",
    ["InlineSnackbar"],
    InlineSnackbarPage,
  ),
];
