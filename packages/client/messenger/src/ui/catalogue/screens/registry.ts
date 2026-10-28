import { entry } from "../entry";
import type { CataloguePage } from "../types";
import { BrandPagePage, FlowPagePage, WebPagePage } from "./flow";
import { PushedScreenPage } from "./pushed";
import { SearchScopesPage } from "./scopes";
import { UnderBarPage } from "./underBar";
import {
  FormScreenPage,
  ListScreenPage,
  ScreenHeaderPage,
  SelectionBarPage,
  SheetScreenPage,
} from "./pages";

/** The pages of `src/ui/screens`: each template sets its own bar, so each is a whole screen. */
export const SCREEN_PAGES: readonly CataloguePage[] = [
  entry(
    "screen-header",
    "Screen header",
    ["ScreenHeader", "ListSheet"],
    ScreenHeaderPage,
    "screen",
  ),
  entry("search-scopes", "Search scopes", ["SearchScopes"], SearchScopesPage),
  entry("pushed-screen", "Pushed screen", ["PushedScreen"], PushedScreenPage),
  entry(
    "list-screen",
    "List screen",
    ["ListScreen", "ListSkeleton"],
    ListScreenPage,
    "screen",
  ),
  entry(
    "form-screen",
    "Form screen",
    ["FormScreen", "FormProfile"],
    FormScreenPage,
    "screen",
  ),
  entry(
    "flow-page",
    "Flow page",
    ["FlowPage", "FlowStack"],
    FlowPagePage,
    "screen",
  ),
  entry("brand-page", "Brand page", ["BrandPage"], BrandPagePage, "screen"),
  entry("web-page", "Web page", ["WebPage"], WebPagePage, "screen"),
  entry(
    "sheet-screen",
    "Sheet screen",
    ["SheetScreen"],
    SheetScreenPage,
    "screen",
  ),
  entry("under-bar", "Under bar", ["UnderBar"], UnderBarPage, "screen"),
  entry(
    "selection-bar",
    "Selection bar",
    ["SelectionBar"],
    SelectionBarPage,
    "screen",
  ),
];
