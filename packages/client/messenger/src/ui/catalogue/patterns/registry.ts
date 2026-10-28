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
} from "./pages";
import { FormProfileSkeletonPage } from "./formProfilePage";
import { ArtPage, SelectableListPage, SelectedStripPage } from "./picker";
import { SignInProvidersPage } from "./signin";

/** The pages of `src/ui/patterns`: every pattern, each variant and state. */
export const PATTERN_PAGES: readonly CataloguePage[] = [
  entry(
    "profile-header",
    "Profile header",
    ["ProfileHeader", "ProfileFace", "ProfileHeaderSkeleton"],
    ProfileHeaderPage,
  ),
  entry(
    "form-profile-skeleton",
    "Form profile skeleton",
    ["FormProfileSkeleton"],
    FormProfileSkeletonPage,
    "form",
  ),
  entry(
    "action-tiles",
    "Action tiles",
    ["ActionTiles"],
    ActionTilesPage,
    "grouped",
  ),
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
    ["SelectedStrip", "StripRoom"],
    SelectedStripPage,
  ),
  entry("choice-card", "Choice card", ["ChoiceCard"], ChoiceCardPage),
  entry("code-display", "Code display", ["CodeDisplay"], CodeDisplayPage),
  entry("icon-list", "Icon list", ["IconList"], IconListPage),
  entry("bullet-list", "Bullet list", ["BulletList"], BulletListPage),
  entry(
    "searchable-picker-sheet",
    "Searchable picker sheet",
    ["SearchablePickerSheet", "pickers", "PickedSheet"],
    SearchablePickerSheetPage,
  ),
  entry("art", "Illustration parts", ["Art"], ArtPage),
  entry(
    "sign-in-providers",
    "Sign-in providers",
    ["SignInProviders"],
    SignInProvidersPage,
  ),
];
