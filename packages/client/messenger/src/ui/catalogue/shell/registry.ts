import { entry } from "../entry";
import type { CataloguePage } from "../types";
import { BarButtonPage, LargeTitleHeaderPage } from "./pages";

/**
 * The pages of `src/ui/shell`. `ShellStack` has no page: it is the navigator
 * every catalogue page runs in, and the coverage test's allowlist says so.
 */
export const SHELL_PAGES: readonly CataloguePage[] = [
  entry(
    "large-title-header",
    "Large title header",
    ["LargeTitleHeader"],
    LargeTitleHeaderPage,
    "screen",
  ),
  entry(
    "bar-button",
    "Bar buttons",
    ["useBarButton", "useBarTextButton"],
    BarButtonPage,
  ),
];
