import { entry } from "../entry";
import type { CataloguePage } from "../types";
import {
  ActionTilesPage,
  BulletListPage,
  ChoiceCardPage,
  CodeDisplayPage,
  IconListPage,
  ProfileHeaderPage,
  SearchablePickerSheetPage,
  SelectableListPage,
  SelectedStripPage,
} from "./pages";

/** The pages of `src/ui/patterns` (UL-08's stub facades; UL-17 fills them). */
export const PATTERN_PAGES: readonly CataloguePage[] = [
  entry(
    "profile-header",
    "Profile header",
    ["ProfileHeader"],
    ProfileHeaderPage,
  ),
  entry("action-tiles", "Action tiles", ["ActionTiles"], ActionTilesPage),
  entry(
    "selectable-list",
    "Selectable list",
    ["SelectableList"],
    SelectableListPage,
    "screen",
  ),
  entry(
    "selected-strip",
    "Selected strip",
    ["SelectedStrip"],
    SelectedStripPage,
  ),
  entry("choice-card", "Choice card", ["ChoiceCard"], ChoiceCardPage),
  entry("code-display", "Code display", ["CodeDisplay"], CodeDisplayPage),
  entry("icon-list", "Icon list", ["IconList"], IconListPage),
  entry("bullet-list", "Bullet list", ["BulletList"], BulletListPage),
  entry(
    "searchable-picker-sheet",
    "Searchable picker sheet",
    ["SearchablePickerSheet"],
    SearchablePickerSheetPage,
  ),
];
